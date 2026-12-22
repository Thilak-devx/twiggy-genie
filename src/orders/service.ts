/**
 * Order Service
 * Handles preview, confirmation, placement, tracking, and cancellation
 * Handles JSON serialization for SQLite compatibility
 */

import prisma from '../common/prisma';
import { Errors } from '../common/errors';
import { validateCartForOrder, getOrCreateActiveCartForPreview } from '../carts/service';
import { PreviewOrderInput, PlaceOrderInput } from '../common/validation';
import { parseAllergens, parseDiet, parseVegType, checkBudget, Diet, Allergen, VegType } from '../common/db';

// Configuration from environment
const CONFIRMATION_EXPIRY_MINUTES = parseInt(process.env.CONFIRMATION_EXPIRY_MINUTES || '10', 10);
const TRAVEL_SPEED_KMH = parseFloat(process.env.TRAVEL_SPEED_KMH || '25');
const HIGH_TOTAL_THRESHOLD = parseInt(process.env.HIGH_TOTAL_THRESHOLD || '2000', 10);
const ETA_BUFFER_MINUTES = 5;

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
  const budget = input.budget ?? profile.defaultBudget;
  const budgetCheck = checkBudget(budget, validatedCart.total);
  if (!budgetCheck.allowed) {
    throw Errors.budgetExceeded(budget!, validatedCart.total);
  }

  // Determine if reconfirmation needed
  const requiresReconfirmation = validatedCart.total > HIGH_TOTAL_THRESHOLD;

  // Create confirmation record
  const expiresAt = new Date(Date.now() + CONFIRMATION_EXPIRY_MINUTES * 60 * 1000);

  const confirmation = await prisma.confirmation.create({
    data: {
      cartId: validatedCart.id,
      userId,
      total: validatedCart.total,
      expiresAt,
      requiresReconfirmation,
      status: 'PENDING',
    },
  });

  // Update cart status
  await prisma.cart.update({
    where: { id: validatedCart.id },
    data: { status: 'PREVIEWED' },
  });

  return {
    confirmationId: confirmation.id,
    total: validatedCart.total,
    etaMinutes,
    requiresReconfirmation,
    expiresAt: confirmation.expiresAt.toISOString(),
  };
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

  // Validate status
  if (confirmation.status !== 'PENDING') {
    throw Errors.invalidConfirmation(`Confirmation status is ${confirmation.status}`);
  }

  // Validate expiry
  if (confirmation.expiresAt < new Date()) {
    await prisma.confirmation.update({
      where: { id: confirmationId },
      data: { status: 'EXPIRED' },
    });
    throw Errors.confirmationExpired(confirmationId);
  }

  // Validate cart ownership
  if (confirmation.cart.userId !== userId) {
    throw Errors.forbidden('Cart belongs to another user');
  }

  // If reconfirmation required, this confirmation cannot be used directly unless user explicitly reconfirms
  if (confirmation.requiresReconfirmation && !input.reconfirmed) {
    throw Errors.reconfirmationRequired(confirmationId, confirmation.total);
  }

  // Re-validate cart items (safety check)
  const { cart: validatedCart, profile } = await validateCartForOrder(userId, confirmation.cartId);

  // Create order
  const order = await prisma.$transaction(async (tx) => {
    // Create order
    const newOrder = await tx.order.create({
      data: {
        userId,
        cartId: confirmation.cartId,
        confirmationId: confirmation.id,
        status: 'PLACED',
        total: confirmation.total,
        etaMinutes: 0, // Will be calculated below
      },
    });

    // Calculate ETA for order
    const restaurant = await tx.restaurant.findUnique({
      where: { id: validatedCart.restaurantId! },
    });

    const maxPrepMinutes = Math.max(...validatedCart.items.map(i => i.prepMinutes));
    const etaMinutes = await calculateEta(
      profile.lat,
      profile.lng,
      restaurant!.lat,
      restaurant!.lng,
      maxPrepMinutes
    );

    // Update order with ETA
    await tx.order.update({
      where: { id: newOrder.id },
      data: { etaMinutes },
    });

    // Update confirmation
    await tx.confirmation.update({
      where: { id: confirmationId },
      data: { status: 'USED' },
    });

    // Update cart
    await tx.cart.update({
      where: { id: validatedCart.id },
      data: { status: 'ORDERED' },
    });

    return { ...newOrder, etaMinutes };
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
  const order = await prisma.order.findUnique({
    where: { id: orderId },
  });

  if (!order) {
    throw Errors.orderNotFound(orderId);
  }

  if (order.userId !== userId) {
    throw Errors.forbidden('Access denied to this order');
  }

  if (!['PLACED', 'ACCEPTED'].includes(order.status)) {
    throw Errors.invalidState(`Cannot cancel order in ${order.status} state`);
  }

  const updatedOrder = await prisma.order.update({
    where: { id: orderId },
    data: { status: 'CANCELLED' },
  });

  return {
    orderId: updatedOrder.id,
    status: updatedOrder.status,
  };
}