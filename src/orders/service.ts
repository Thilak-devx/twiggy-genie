/**
 * Order Service
 * Handles preview, confirmation, placement, tracking, and cancellation
 * Handles JSON serialization for SQLite compatibility
 */

import prisma from '../common/prisma';
import { Errors } from '../common/errors';
import { validateCartForOrder, getOrCreateActiveCartForPreview } from '../carts/service';
import { ApproveConfirmationInput, PreviewOrderInput, PlaceOrderInput } from '../common/validation';
import { checkBudget } from '../common/db';

// Configuration from environment
const CONFIRMATION_EXPIRY_MINUTES = parseInt(process.env.CONFIRMATION_EXPIRY_MINUTES || '10', 10);
const TRAVEL_SPEED_KMH = parseFloat(process.env.TRAVEL_SPEED_KMH || '25');
const HIGH_TOTAL_THRESHOLD = parseInt(process.env.HIGH_TOTAL_THRESHOLD || '2000', 10);
const ETA_BUFFER_MINUTES = 5;

interface ConfirmationSnapshot {
  restaurantId: string | null;
  restaurantName: string | null;
  address: string;
  lat: number;
  lng: number;
  total: number;
  items: Array<{ dishId: string; dishName: string; quantity: number; unitPrice: number }>;
}

function createConfirmationSnapshot(
  cart: Awaited<ReturnType<typeof validateCartForOrder>>['cart'],
  profile: Awaited<ReturnType<typeof validateCartForOrder>>['profile'],
): ConfirmationSnapshot {
  return {
    restaurantId: cart.restaurantId,
    restaurantName: cart.restaurantName,
    address: profile.address,
    lat: profile.lat,
    lng: profile.lng,
    total: cart.total,
    items: cart.items
      .map((item) => ({
        dishId: item.dishId,
        dishName: item.dishName,
        quantity: item.quantity,
        unitPrice: item.price,
      }))
      .sort((a, b) => a.dishId.localeCompare(b.dishId)),
  };
}

function assertConfirmationMatchesCart(
  confirmation: { total: number; cartSnapshot: string },
  cart: Awaited<ReturnType<typeof validateCartForOrder>>['cart'],
  profile: Awaited<ReturnType<typeof validateCartForOrder>>['profile'],
): void {
  let savedSnapshot: ConfirmationSnapshot;
  try {
    savedSnapshot = JSON.parse(confirmation.cartSnapshot) as ConfirmationSnapshot;
  } catch {
    throw Errors.invalidConfirmation('Confirmation snapshot is invalid. Preview the order again.');
  }

  const currentSnapshot = createConfirmationSnapshot(cart, profile);
  if (
    savedSnapshot.total !== confirmation.total ||
    JSON.stringify(savedSnapshot) !== JSON.stringify(currentSnapshot)
  ) {
    throw Errors.invalidConfirmation('Cart, prices, restaurant, or delivery details changed. Preview the order again.');
  }
}

function assertNotExpired(expiresAt: Date, confirmationId: string): void {
  if (expiresAt.getTime() <= Date.now()) throw Errors.confirmationExpired(confirmationId);
}

/**
 * Calculate haversine distance between two points (km)
 */
function haversineDistance(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371; // Earth radius in km
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function toRad(deg: number): number {
  return deg * (Math.PI / 180);
}

/**
 * Calculate ETA for an order
 */
async function calculateEta(
  userLat: number,
  userLng: number,
  restaurantLat: number,
  restaurantLng: number,
  prepMinutes: number
): Promise<number> {
  // If coordinates are missing (0,0), use default ETA based on prep time only
  if (!userLat || !userLng || !restaurantLat || !restaurantLng ||
      userLat === 0 || userLng === 0 || restaurantLat === 0 || restaurantLng === 0) {
    return prepMinutes + ETA_BUFFER_MINUTES;
  }
  
  const distanceKm = haversineDistance(userLat, userLng, restaurantLat, restaurantLng);
  const travelMinutes = (distanceKm / TRAVEL_SPEED_KMH) * 60;
  return Math.ceil(prepMinutes + travelMinutes + ETA_BUFFER_MINUTES);
}

/**
 * Preview order - validates cart, computes total/ETA, creates confirmation
 */
export async function previewOrder(userId: string, input: PreviewOrderInput = {}) {
  const cart = await getOrCreateActiveCartForPreview(userId);
  const { cart: validatedCart, profile } = await validateCartForOrder(userId, cart.id);

  // Get restaurant for ETA calculation
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: validatedCart.restaurantId! },
  });

  if (!restaurant) {
    throw Errors.restaurantNotFound(validatedCart.restaurantId!);
  }

  // Cross-city validation: user's profile city must match restaurant city
  // Normalize by trimming whitespace and lowercasing before comparison.
  // Fail closed if either city is missing or invalid.
  const normalizeCity = (value: string | undefined | null): string => {
    return (value ?? '').trim().toLowerCase();
  };

  const userCity = normalizeCity(profile.city);
  const restaurantCity = normalizeCity(restaurant.city);

  if (!userCity) {
    throw Errors.validationError('Delivery address is not set. Please save your delivery address before placing an order.');
  }

  if (!userCity || !restaurantCity) {
    throw Errors.crossCityOrder(userCity || '(not set)', restaurantCity || '(not set)');
  }

  if (userCity !== restaurantCity) {
    console.log(`DEBUG: cross-city block: userCity=${userCity}, restaurantCity=${restaurantCity}`);
    throw Errors.crossCityOrder(userCity, restaurantCity);
  }

  // Calculate max prep time (parallel kitchen assumption)
  const maxPrepMinutes = Math.max(...validatedCart.items.map(i => i.prepMinutes));

  // Calculate ETA
  const etaMinutes = await calculateEta(
    profile.lat,
    profile.lng,
    restaurant.lat,
    restaurant.lng,
    maxPrepMinutes
  );

  // Check budget (use intent budget if provided, else profile default)
  // A per-order budget is an existing user-facing option. Regardless of the
  // supplied cap, the mandatory high-value approval threshold below is derived
  // from the server-calculated total and cannot be overridden by the model.
  const budget = input.budget ?? profile.defaultBudget;
  const budgetCheck = checkBudget(budget ?? null, validatedCart.total);
  if (!budgetCheck.allowed) {
    throw Errors.budgetExceeded(budget!, validatedCart.total);
  }

  // Determine if reconfirmation needed
  const requiresReconfirmation = validatedCart.total > HIGH_TOTAL_THRESHOLD;

  const snapshot = createConfirmationSnapshot(validatedCart, profile);
  const expiresAt = new Date(Date.now() + CONFIRMATION_EXPIRY_MINUTES * 60 * 1000);

  const confirmation = await prisma.$transaction(async (tx) => {
    const created = await tx.confirmation.create({
      data: {
        cartId: validatedCart.id,
        userId,
        total: validatedCart.total,
        cartSnapshot: JSON.stringify(snapshot),
        expiresAt,
        requiresReconfirmation,
        status: 'PENDING',
        approvalCount: 0,
      },
    });
    await tx.cart.update({ where: { id: validatedCart.id }, data: { status: 'PREVIEWED' } });
    return created;
  });

  return {
    confirmationId: confirmation.id,
    total: validatedCart.total,
    etaMinutes,
    requiresReconfirmation,
    expiresAt: confirmation.expiresAt.toISOString(),
    items: validatedCart.items.map((item) => ({
      dishId: item.dishId,
      dishName: item.dishName,
      quantity: item.quantity,
      unitPrice: item.price,
      lineTotal: item.lineTotal,
    })),
    restaurant: { id: restaurant.id, name: restaurant.name },
    deliveryAddress: profile.address,
  };
}

/**
 * Record an authenticated human approval. MCP tools intentionally have no route
 * to this operation. High value orders need an initial approval and a distinct
 * high value confirmation request before they become APPROVED.
 */
export async function approveConfirmation(
  userId: string,
  confirmationId: string,
  input: ApproveConfirmationInput,
) {
  const confirmation = await prisma.confirmation.findUnique({ where: { id: confirmationId } });
  if (!confirmation) throw Errors.confirmationNotFound(confirmationId);
  if (confirmation.userId !== userId) throw Errors.forbidden('Confirmation belongs to another user');
  if (confirmation.status !== 'PENDING') {
    throw Errors.invalidConfirmation(`Confirmation status is ${confirmation.status}`);
  }
  assertNotExpired(confirmation.expiresAt, confirmationId);

  const isHighValue = confirmation.requiresReconfirmation;
  const expectedStage = isHighValue
    ? (confirmation.approvalCount === 0 ? 'INITIAL' : confirmation.approvalCount === 1 ? 'HIGH_VALUE' : null)
    : (confirmation.approvalCount === 0 ? 'INITIAL' : null);
  if (input.stage !== expectedStage) {
    throw Errors.invalidConfirmation(isHighValue
      ? 'A separate high value confirmation is required.'
      : 'This approval step is not valid.');
  }

  return prisma.$transaction(async (tx) => {
    const nextStatus = !isHighValue || input.stage === 'HIGH_VALUE' ? 'APPROVED' : 'PENDING';
    const claimed = await tx.confirmation.updateMany({
      where: {
        id: confirmationId,
        userId,
        status: 'PENDING',
        approvalCount: confirmation.approvalCount,
        expiresAt: { gt: new Date() },
      },
      data: { approvalCount: { increment: 1 }, status: nextStatus },
    });
    if (claimed.count !== 1) throw Errors.invalidConfirmation('Confirmation changed or expired. Preview the order again.');

    const current = await tx.confirmation.findUnique({ where: { id: confirmationId } });
    if (!current) throw Errors.confirmationNotFound(confirmationId);
    const validated = await validateCartForOrder(userId, current.cartId, tx);
    assertConfirmationMatchesCart(current, validated.cart, validated.profile);

    return {
      confirmationId,
      status: nextStatus,
      requiresSecondApproval: isHighValue && input.stage === 'INITIAL',
      total: current.total,
    };
  });
}

/**
 * Place order using confirmation
 */
export async function placeOrder(userId: string, input: PlaceOrderInput) {
  const { confirmationId } = input;

  // Find confirmation
  const confirmation = await prisma.confirmation.findUnique({
    where: { id: confirmationId },
    include: { cart: { include: { items: { include: { dish: true } } } } },
  });

  if (!confirmation) {
    throw Errors.confirmationNotFound(confirmationId);
  }

  // Validate ownership
  if (confirmation.userId !== userId) {
    throw Errors.forbidden('Confirmation belongs to another user');
  }

  assertNotExpired(confirmation.expiresAt, confirmationId);

  // Validate status
  if (confirmation.status !== 'APPROVED') {
    if (confirmation.status === 'PENDING') {
      throw Errors.invalidConfirmation('Order requires explicit human approval before placement.');
    }
    throw Errors.invalidConfirmation(`Confirmation status is ${confirmation.status}`);
  }

  // Validate cart ownership
  if (confirmation.cart.userId !== userId) {
    throw Errors.forbidden('Cart belongs to another user');
  }

  const order = await prisma.$transaction(async (tx) => {
    const consumed = await tx.confirmation.updateMany({
      where: {
        id: confirmationId,
        userId,
        status: 'APPROVED',
        expiresAt: { gt: new Date() },
      },
      data: { status: 'USED' },
    });
    if (consumed.count !== 1) throw Errors.invalidConfirmation('Confirmation is expired, already used, or not approved.');

    const current = await tx.confirmation.findUnique({ where: { id: confirmationId } });
    if (!current) throw Errors.confirmationNotFound(confirmationId);
    const { cart: validatedCart, profile } = await validateCartForOrder(userId, current.cartId, tx);
    assertConfirmationMatchesCart(current, validatedCart, profile);

    const restaurant = await tx.restaurant.findUnique({ where: { id: validatedCart.restaurantId! } });
    if (!restaurant) throw Errors.restaurantNotFound(validatedCart.restaurantId!);

    const maxPrepMinutes = Math.max(...validatedCart.items.map(i => i.prepMinutes));
    const etaMinutes = await calculateEta(
      profile.lat,
      profile.lng,
      restaurant!.lat,
      restaurant!.lng,
      maxPrepMinutes
    );

    const newOrder = await tx.order.create({
      data: {
        userId,
        cartId: current.cartId,
        confirmationId: current.id,
        status: 'PLACED',
        total: validatedCart.total,
        etaMinutes,
      },
    });

    const updatedCart = await tx.cart.updateMany({
      where: { id: validatedCart.id, userId, status: { in: ['ACTIVE', 'PREVIEWED'] } },
      data: { status: 'ORDERED' },
    });
    if (updatedCart.count !== 1) throw Errors.invalidConfirmation('Cart changed during order placement.');

    return newOrder;
  });

  return {
    orderId: order.id,
    status: order.status,
    total: order.total,
    etaMinutes: order.etaMinutes,
  };
}

/**
 * Track order status
 */
export async function trackOrder(userId: string, orderId: string) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      cart: {
        include: {
          items: { include: { dish: true } },
          restaurant: true,
        },
      },
    },
  });

  if (!order) {
    throw Errors.orderNotFound(orderId);
  }

  if (order.userId !== userId) {
    throw Errors.forbidden('Access denied to this order');
  }

  const items = order.cart.items.map(item => ({
    dishId: item.dishId,
    dishName: item.dish.name,
    quantity: item.quantity,
    price: item.dish.price,
    lineTotal: item.dish.price * item.quantity,
  }));

  return {
    orderId: order.id,
    status: order.status,
    etaMinutes: order.etaMinutes,
    total: order.total,
    items,
    restaurant: order.cart.restaurant ? {
      id: order.cart.restaurant.id,
      name: order.cart.restaurant.name,
    } : null,
    createdAt: order.createdAt,
  };
}

/**
 * Cancel order (only in PLACED or ACCEPTED state)
 */
export async function cancelOrder(userId: string, orderId: string) {
  let order = await prisma.order.findUnique({
    where: { id: orderId },
  });

  if (!order) {
    throw Errors.orderNotFound(orderId);
  }

  if (order.userId !== userId) {
    throw Errors.forbidden('Access denied to this order');
  }

  // Compare-and-set the observed status so cancellation cannot overwrite a
  // later simulator transition, and the simulator cannot resurrect a cancel.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (!['PLACED', 'ACCEPTED'].includes(order.status)) {
      throw Errors.invalidState(`Cannot cancel order in ${order.status} state`);
    }

    const result = await prisma.order.updateMany({
      where: { id: orderId, userId, status: order.status },
      data: { status: 'CANCELLED' },
    });
    if (result.count === 1) return { orderId, status: 'CANCELLED' };

    order = await prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw Errors.orderNotFound(orderId);
    if (order.userId !== userId) throw Errors.forbidden('Access denied to this order');
  }

  throw Errors.invalidState('Order status changed while cancellation was being processed');
}
