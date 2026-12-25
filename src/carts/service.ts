/**
 * Cart Service
 * Per-user cart ownership and isolation with guardrails
 * Handles JSON serialization for SQLite compatibility
 */

import prisma from '../common/prisma';
import { Prisma, PrismaClient } from '@prisma/client';
import { Errors } from '../common/errors';
import { AddToCartOutput, UpdateCartItemOutput } from '../common/validation';
import { parseAllergens, parseAllergenMetadata, parseDietStrict, parseVegType, parseVegTypeStrict, checkDietCompatibility, checkAllergenConflict, Diet, Allergen, VegType } from '../common/db';

export interface CartItemData {
  id: string;
  dishId: string;
  dishName: string;
  quantity: number;
  price: number;
  lineTotal: number;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: Allergen[];
  prepMinutes: number;
}

export interface CartData {
  id: string;
  userId: string;
  restaurantId: string | null;
  restaurantName: string | null;
  status: string;
  items: CartItemData[];
  total: number;
  itemCount: number;
  createdAt: Date;
  updatedAt: Date;
}

function assertDishCompatibleWithProfile(
  profile: { diet: string; allergens: string },
  dish: { id: string; name: string; vegType: string; jainFriendly: boolean; allergens: string },
): void {
  const diet = parseDietStrict(profile.diet);
  const profileAllergenMetadata = parseAllergenMetadata(profile.allergens);
  const dishVegType = parseVegTypeStrict(dish.vegType);
  const dishAllergenMetadata = parseAllergenMetadata(dish.allergens);
  if (!diet || !profileAllergenMetadata.known || !dishVegType || !dishAllergenMetadata.known) {
    throw Errors.guardrailMetadataUnavailable();
  }

  const dietCheck = checkDietCompatibility(diet, dishVegType, dish.jainFriendly);
  if (!dietCheck.allowed) throw Errors.dietConflict(diet, dish.id, dish.name, dishVegType);

  const allergenCheck = checkAllergenConflict(profileAllergenMetadata.allergens, dishAllergenMetadata.allergens);
  if (!allergenCheck.allowed) throw Errors.allergenConflict(allergenCheck.conflicts[0], dish.id, dish.name);
}

/**
 * Get or create active cart for user
 * Considers both ACTIVE and PREVIEWED carts as active
 */
export async function getOrCreateActiveCart(userId: string): Promise<CartData> {
  let cart = await prisma.cart.findFirst({
    where: { 
      userId, 
      status: { in: ['ACTIVE', 'PREVIEWED'] }
    },
    include: {
      items: {
        include: { dish: true },
      },
      restaurant: true,
    },
  });

  if (!cart) {
    cart = await prisma.cart.create({
      data: { userId, status: 'ACTIVE' },
      include: {
        items: { include: { dish: true } },
        restaurant: true,
      },
    });
  }

  return formatCart(cart);
}

/**
 * Get or create active cart for preview (internal helper)
 * Considers both ACTIVE and PREVIEWED carts as active
 */
export async function getOrCreateActiveCartForPreview(userId: string) {
  let cart = await prisma.cart.findFirst({
    where: { userId, status: { in: ['ACTIVE', 'PREVIEWED'] } },
    include: {
      items: { include: { dish: true } },
      restaurant: true,
    },
  });

  if (!cart) {
    throw Errors.cartEmpty();
  }

  return cart;
}

/**
 * Get cart by ID (with ownership check)
 */
export async function getCart(userId: string, cartId: string): Promise<CartData> {
  const cart = await prisma.cart.findUnique({
    where: { id: cartId },
    include: {
      items: { include: { dish: true } },
      restaurant: true,
    },
  });

  if (!cart) {
    throw Errors.cartNotFound(cartId);
  }

  if (cart.userId !== userId) {
    throw Errors.forbidden('Access denied to this cart');
  }

  return formatCart(cart);
}

/**
 * Add item to cart with full guardrail validation
 */
export async function addToCart(userId: string, input: AddToCartOutput): Promise<CartData> {
  const { dishId, quantity } = input;

  // Get dish with restaurant
  const dish = await prisma.dish.findUnique({
    where: { id: dishId },
    include: { restaurant: true },
  });

  if (!dish) {
    throw Errors.dishNotFound(dishId);
  }

  // Get user profile for guardrails
  const profile = await prisma.profile.findUnique({ where: { userId } });
  if (!profile) {
    throw Errors.profileNotFound(userId);
  }

  assertDishCompatibleWithProfile(profile, dish);

  // Get or create active cart
  let cart = await prisma.cart.findFirst({
    where: { userId, status: { in: ['ACTIVE', 'PREVIEWED'] } },
    include: { items: true, restaurant: true },
  });

  if (!cart) {
    cart = await prisma.cart.create({
      data: { userId, status: 'ACTIVE', restaurantId: dish.restaurantId },
      include: { items: true, restaurant: true },
    });
  }

  // A profile may have changed since earlier turns. Refuse to extend a cart
  // that no longer satisfies its current server-side restrictions.
  if (cart.items.length > 0) await validateCartForOrder(userId, cart.id);

  // Validate restaurant consistency
  if (cart.restaurantId && cart.restaurantId !== dish.restaurantId) {
    throw Errors.wrongRestaurant(cart.restaurantId, dish.restaurantId);
  }

  // Validate restaurant is open
  if (!dish.restaurant.isOpen) {
    throw Errors.restaurantClosed(dish.restaurantId, dish.restaurant.name);
  }

  // Add or update cart item
  const existingItem = cart.items.find(item => item.dishId === dishId);

  await prisma.$transaction(async (tx) => {
    if (existingItem) {
      await tx.cartItem.update({
        where: { id: existingItem.id },
        data: { quantity: existingItem.quantity + quantity },
      });
    } else {
      await tx.cartItem.create({
        data: {
          cartId: cart.id,
          dishId,
          quantity,
        },
      });
      // Set restaurant on cart if first item
      if (!cart.restaurantId) {
        await tx.cart.update({
          where: { id: cart.id },
          data: { restaurantId: dish.restaurantId },
        });
      }
    }
  });

  // Return updated cart
  return getCart(userId, cart.id);
}

/**
 * Update cart item quantity (0 = remove)
 */
export async function updateCartItem(userId: string, input: UpdateCartItemOutput): Promise<CartData> {
  const { dishId, quantity } = input;

  const cart = await getOrCreateActiveCart(userId);
  const cartItem = cart.items.find(item => item.dishId === dishId);

  if (!cartItem) {
    throw Errors.dishNotFound(dishId);
  }

  if (quantity === 0) {
    await prisma.cartItem.delete({ where: { id: cartItem.id } });
  } else {
    await validateCartForOrder(userId, cart.id);
    await prisma.cartItem.update({
      where: { id: cartItem.id },
      data: { quantity },
    });
  }

  // If cart becomes empty, clear restaurantId
  const remainingItems = await prisma.cartItem.count({ where: { cartId: cart.id } });
  if (remainingItems === 0) {
    await prisma.cart.update({
      where: { id: cart.id },
      data: { restaurantId: null },
    });
  }

  return getCart(userId, cart.id);
}

/**
 * Remove item from cart
 */
export async function removeFromCart(userId: string, dishId: string): Promise<CartData> {
  return updateCartItem(userId, { dishId, quantity: 0 });
}

/**
 * Clear entire cart
 */
export async function clearCart(userId: string): Promise<CartData> {
  const cart = await getOrCreateActiveCart(userId);

  await prisma.$transaction([
    prisma.cartItem.deleteMany({ where: { cartId: cart.id } }),
    prisma.cart.update({
      where: { id: cart.id },
      data: { restaurantId: null },
    }),
  ]);

  return getCart(userId, cart.id);
}

/**
 * Validate cart for preview/order (re-check all guardrails)
 */
export async function validateCartForOrder(
  userId: string,
  cartId: string,
  client: PrismaClient | Prisma.TransactionClient = prisma,
): Promise<{
  cart: CartData;
  profile: { diet: Diet; allergens: Allergen[]; defaultBudget: number | null; address: string; city: string; lat: number; lng: number };
}> {
  const rawCart = await client.cart.findUnique({
    where: { id: cartId },
    include: { items: { include: { dish: true } }, restaurant: true },
  });
  if (!rawCart) throw Errors.cartNotFound(cartId);
  if (rawCart.userId !== userId) throw Errors.forbidden('Access denied to this cart');
  const cart = formatCart(rawCart);

  if (cart.items.length === 0) {
    throw Errors.cartEmpty();
  }

  const profile = await client.profile.findUnique({ where: { userId } });
  if (!profile) {
    throw Errors.profileNotFound(userId);
  }

  const userDiet = parseDietStrict(profile.diet);
  const profileAllergenMetadata = parseAllergenMetadata(profile.allergens);
  if (!userDiet || !profileAllergenMetadata.known) throw Errors.guardrailMetadataUnavailable();
  const userAllergens = profileAllergenMetadata.allergens;

  // Re-validate all items against current profile
  for (const item of cart.items) {
    const dish = await client.dish.findUnique({ where: { id: item.dishId }, include: { restaurant: true } });
    if (!dish) {
      throw Errors.dishNotFound(item.dishId);
    }

    if (!dish.restaurant.isOpen) {
      throw Errors.restaurantClosed(dish.restaurantId, dish.restaurant.name);
    }
    if (cart.restaurantId !== dish.restaurantId) {
      throw Errors.wrongRestaurant(cart.restaurantId ?? '', dish.restaurantId);
    }

    assertDishCompatibleWithProfile(profile, dish);
  }

  return { 
    cart, 
    profile: { 
      diet: userDiet, 
      allergens: userAllergens, 
      defaultBudget: profile.defaultBudget,
      address: profile.address,
      city: profile.city,
      lat: profile.lat,
      lng: profile.lng,
    } 
  };
}

/**
 * Format cart for API response
 */
function formatCart(cart: any): CartData {
  const items: CartItemData[] = cart.items.map((item: any) => ({
    id: item.id,
    dishId: item.dishId,
    dishName: item.dish.name,
    quantity: item.quantity,
    price: item.dish.price,
    lineTotal: item.dish.price * item.quantity,
    vegType: parseVegType(item.dish.vegType),
    jainFriendly: item.dish.jainFriendly,
    spiceLevel: item.dish.spiceLevel,
    allergens: parseAllergens(item.dish.allergens),
    prepMinutes: item.dish.prepMinutes,
  }));

  const total = items.reduce((sum, item) => sum + item.lineTotal, 0);

  return {
    id: cart.id,
    userId: cart.userId,
    restaurantId: cart.restaurantId,
    restaurantName: cart.restaurant?.name ?? null,
    status: cart.status,
    items,
    total,
    itemCount: items.reduce((sum, item) => sum + item.quantity, 0),
    createdAt: cart.createdAt,
    updatedAt: cart.updatedAt,
  };
}
