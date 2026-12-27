/**
 * Commerce Contract Tests (M2)
 * Tests for search, menu, cart mutations, ETA, preview, place, track, cancel, lifecycle
 */

import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { testPrisma, createTestUserWithProfile, uniqueId } from './setup';
import { searchRestaurants, getMenu } from '../src/restaurants/service';
import { getOrCreateActiveCart, addToCart, updateCartItem, removeFromCart, clearCart, validateCartForOrder } from '../src/carts/service';
import { approveConfirmation, previewOrder, placeOrder, trackOrder, cancelOrder } from '../src/orders/service';
import { getLifecycleSimulator, advanceOrderManually, stopLifecycleSimulator } from '../src/simulator/lifecycle';
import { Errors } from '../src/common/errors';
import { parseAllergens } from '../src/common/db';

async function approveAndPlace(userId: string, confirmationId: string, highValue = false) {
  await approveConfirmation(userId, confirmationId, { stage: 'INITIAL' });
  if (highValue) await approveConfirmation(userId, confirmationId, { stage: 'HIGH_VALUE' });
  return placeOrder(userId, { confirmationId });
}

describe('Commerce API Contract Tests (M2)', () => {
  let user: Awaited<ReturnType<typeof createTestUserWithProfile>>;
  let otherUser: Awaited<ReturnType<typeof createTestUserWithProfile>>;
  let vegDishId: string;
  let nonVegDishId: string;
  let jainDishId: string;
  let peanutDishId: string;
  let expensiveDishId: string;
  let restaurantId: string;
  let closedRestaurantId: string;

  beforeEach(async () => {
    // Create test users with profiles
    user = await createTestUserWithProfile({
      email: 'commerceuser@example.com',
      diet: 'VEG',
      allergens: ['PEANUT'],
      defaultBudget: 1000,
      address: 'Commerce Test Address',
      lat: 12.9716,
      lng: 77.5946,
    });

    otherUser = await createTestUserWithProfile({
      email: 'othercommerce@example.com',
      diet: 'NONVEG',
      allergens: [],
      defaultBudget: 2000,
      address: 'Other Address',
      lat: 12.98,
      lng: 77.60,
    });

    // Create test restaurants
    const restaurant = await testPrisma.restaurant.create({
      data: {
        id: uniqueId('R'),
        name: 'Test Restaurant',
        city: 'Bengaluru',
        cuisine: 'South Indian',
        description: 'Test restaurant',
        lat: 12.97,
        lng: 77.59,
        rating: 4.5,
        openHours: '10:00-23:00',
        isOpen: true,
        priceBand: 2,
      },
    });
    restaurantId = restaurant.id;

    const closedRestaurant = await testPrisma.restaurant.create({
      data: {
        id: uniqueId('R'),
        name: 'Closed Restaurant',
        city: 'Bengaluru',
        cuisine: 'North Indian',
        description: 'Closed for renovation',
        lat: 12.98,
        lng: 77.60,
        rating: 4.0,
        openHours: '10:00-23:00',
        isOpen: false,
        priceBand: 2,
      },
    });
    closedRestaurantId = closedRestaurant.id;

    // Create test dishes
    const vegDish = await testPrisma.dish.create({
      data: {
        id: uniqueId('D'),
        restaurantId,
        name: 'Masala Dosa',
        vegType: 'VEG',
        jainFriendly: true,
        spiceLevel: 2,
        allergens: '["GLUTEN"]',
        price: 150,
        prepMinutes: 15,
        rating: 4.5,
      },
    });
    vegDishId = vegDish.id;

    const nonVegDish = await testPrisma.dish.create({
      data: {
        id: uniqueId('D'),
        restaurantId,
        name: 'Chicken Biryani',
        vegType: 'NONVEG',
        jainFriendly: false,
        spiceLevel: 3,
        allergens: '[]',
        price: 250,
        prepMinutes: 25,
        rating: 4.3,
      },
    });
    nonVegDishId = nonVegDish.id;

    const jainDish = await testPrisma.dish.create({
      data: {
        id: uniqueId('D'),
        restaurantId,
        name: 'Jain Pulao',
        vegType: 'VEG',
        jainFriendly: true,
        spiceLevel: 1,
        allergens: '[]',
        price: 180,
        prepMinutes: 20,
        rating: 4.7,
      },
    });
    jainDishId = jainDish.id;

    const peanutDish = await testPrisma.dish.create({
      data: {
        id: uniqueId('D'),
        restaurantId,
        name: 'Peanut Curry',
        vegType: 'VEG',
        jainFriendly: false,
        spiceLevel: 2,
        allergens: '["PEANUT"]',
        price: 180,
        prepMinutes: 15,
        rating: 4.2,
      },
    });
    peanutDishId = peanutDish.id;

    const expensiveDish = await testPrisma.dish.create({
      data: {
        id: uniqueId('D'),
        restaurantId,
        name: 'Premium Thali',
        vegType: 'VEG',
        jainFriendly: true,
        spiceLevel: 2,
        allergens: '[]',
        price: 2500,
        prepMinutes: 30,
        rating: 4.8,
      },
    });
    expensiveDishId = expensiveDish.id;
  });

  describe('Restaurant Search', () => {
    it('should return all open restaurants by default', async () => {
      const result = await searchRestaurants({});
      expect(result.restaurants.length).toBeGreaterThan(0);
      expect(result.restaurants.every(r => r.city && r.cuisine)).toBe(true);
      expect(result.restaurants.every(r => r.display_description)).toBe(true);
    });

    it('should filter by city', async () => {
      const result = await searchRestaurants({ city: 'Bengaluru' });
      expect(result.restaurants.length).toBeGreaterThan(0);
      expect(result.restaurants.every(r => r.city === 'Bengaluru')).toBe(true);
    });

    it('should filter by cuisine', async () => {
      const result = await searchRestaurants({ cuisine: 'South Indian' });
      expect(result.restaurants.length).toBeGreaterThan(0);
      expect(result.restaurants.every(r => r.cuisine === 'South Indian')).toBe(true);
    });

    it('should filter by price band', async () => {
      const result = await searchRestaurants({ priceBand: 2 });
      expect(result.restaurants.length).toBeGreaterThan(0);
      expect(result.restaurants.every(r => r.price_band === 2)).toBe(true);
    });

    it('should exclude closed restaurants by default', async () => {
      const result = await searchRestaurants({});
      expect(result.restaurants.every(r => r.id !== closedRestaurantId)).toBe(true);
    });

    it('should include closed restaurants when isOpen=false', async () => {
      const result = await searchRestaurants({ isOpen: false });
      expect(result.restaurants.some(r => r.id === closedRestaurantId)).toBe(true);
    });

    it('should respect pagination', async () => {
      const result = await searchRestaurants({ limit: 1, offset: 0 });
      expect(result.restaurants).toHaveLength(1);
      expect(result.limit).toBe(1);
      expect(result.offset).toBe(0);
      expect(result.total).toBeGreaterThanOrEqual(1);
    });

    it('should sort by rating descending', async () => {
      const result = await searchRestaurants({ city: 'Bengaluru' });
      for (let i = 1; i < result.restaurants.length; i++) {
        expect(result.restaurants[i - 1].rating).toBeGreaterThanOrEqual(result.restaurants[i].rating);
      }
    });

    it('should return display_description as opaque string', async () => {
      const result = await searchRestaurants({ city: 'Bengaluru' });
      expect(result.restaurants[0].display_description).toBeDefined();
      expect(typeof result.restaurants[0].display_description).toBe('string');
    });
  });

  describe('Menu Retrieval', () => {
    it('should return restaurant info and dishes', async () => {
      const result = await getMenu(restaurantId);
      expect(result.restaurant.id).toBe(restaurantId);
      expect(result.restaurant.name).toBe('Test Restaurant');
      expect(result.restaurant.isOpen).toBe(true);
      expect(result.dishes.length).toBeGreaterThan(0);
    });

    it('should return dishes with all structured fields', async () => {
      const result = await getMenu(restaurantId);
      const dish = result.dishes[0];
      expect(dish.id).toBeDefined();
      expect(dish.name).toBeDefined();
      expect(dish.veg_type).toBeDefined();
      expect(dish.jain_friendly).toBeDefined();
      expect(dish.spice_level).toBeDefined();
      expect(Array.isArray(dish.allergens)).toBe(true);
      expect(dish.price).toBeDefined();
      expect(dish.prep_minutes).toBeDefined();
      expect(dish.rating).toBeDefined();
    });

    it('should parse allergens from JSON string', async () => {
      const result = await getMenu(restaurantId);
      const peanutDish = result.dishes.find(d => d.name === 'Peanut Curry');
      expect(peanutDish).toBeDefined();
      expect(peanutDish!.allergens).toContain('PEANUT');
    });

    it('should not include description in dish response', async () => {
      const result = await getMenu(restaurantId);
      expect(result.dishes[0]).not.toHaveProperty('description');
    });

    it('should throw for non-existent restaurant', async () => {
      await expect(getMenu('R999')).rejects.toThrow('Restaurant not found');
    });

    it('should throw for closed restaurant', async () => {
      await expect(getMenu(closedRestaurantId)).rejects.toThrow('Restaurant is closed');
    });
  });

  describe('Cart Mutations', () => {
    it('should add VEG dish to VEG user cart', async () => {
      const cart = await addToCart(user.id, { dishId: vegDishId, quantity: 2 });
      expect(cart.items).toHaveLength(1);
      expect(cart.items[0].dishId).toBe(vegDishId);
      expect(cart.items[0].quantity).toBe(2);
      expect(cart.total).toBe(300);
    });

    it('should reject NONVEG dish for VEG user', async () => {
      await expect(addToCart(user.id, { dishId: nonVegDishId, quantity: 1 }))
        .rejects.toThrow('incompatible with diet');
    });

    it('should allow NONVEG dish for NONVEG user', async () => {
      const cart = await addToCart(otherUser.id, { dishId: nonVegDishId, quantity: 1 });
      expect(cart.items).toHaveLength(1);
      expect(cart.items[0].dishId).toBe(nonVegDishId);
    });

    it('should reject dish with user allergen', async () => {
      await expect(addToCart(user.id, { dishId: peanutDishId, quantity: 1 }))
        .rejects.toThrow('contains allergen');
    });

    it('should allow dish with allergen for user without that allergen', async () => {
      const cart = await addToCart(otherUser.id, { dishId: peanutDishId, quantity: 1 });
      expect(cart.items).toHaveLength(1);
    });

    it('should reject dish from closed restaurant', async () => {
      const closedDish = await testPrisma.dish.create({
        data: {
          id: uniqueId('D'),
          restaurantId: closedRestaurantId,
          name: 'Closed Dish',
          vegType: 'VEG',
          jainFriendly: true,
          spiceLevel: 1,
          allergens: '[]',
          price: 100,
          prepMinutes: 10,
          rating: 4.0,
        },
      });

      await expect(addToCart(user.id, { dishId: closedDish.id, quantity: 1 }))
        .rejects.toThrow('Restaurant is closed');
    });

    it('should enforce single restaurant per cart', async () => {
      const restaurant2 = await testPrisma.restaurant.create({
        data: {
          id: uniqueId('R'),
          name: 'Test Restaurant 2',
          city: 'Bengaluru',
          cuisine: 'Chinese',
          description: 'Test',
          lat: 12.98,
          lng: 77.60,
          rating: 4.0,
          openHours: '10:00-23:00',
          isOpen: true,
          priceBand: 2,
        },
      });

      const dish2 = await testPrisma.dish.create({
        data: {
          id: uniqueId('D'),
          restaurantId: restaurant2.id,
          name: 'Fried Rice',
          vegType: 'VEG',
          jainFriendly: true,
          spiceLevel: 1,
          allergens: '[]',
          price: 100,
          prepMinutes: 10,
          rating: 4.0,
        },
      });

      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });
      await expect(addToCart(user.id, { dishId: dish2.id, quantity: 1 }))
        .rejects.toThrow('different restaurants');
    });

    it('should increment quantity for same dish', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });
      const cart = await addToCart(user.id, { dishId: vegDishId, quantity: 2 });
      expect(cart.items).toHaveLength(1);
      expect(cart.items[0].quantity).toBe(3);
      expect(cart.total).toBe(450);
    });

    it('should update item quantity', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });
      const cart = await updateCartItem(user.id, { dishId: vegDishId, quantity: 5 });
      expect(cart.items[0].quantity).toBe(5);
      expect(cart.total).toBe(750);
    });

    it('should remove item when quantity set to 0', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });
      const cart = await updateCartItem(user.id, { dishId: vegDishId, quantity: 0 });
      expect(cart.items).toHaveLength(0);
      expect(cart.total).toBe(0);
    });

    it('should clear restaurantId when cart becomes empty', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });
      await updateCartItem(user.id, { dishId: vegDishId, quantity: 0 });
      const cart = await getOrCreateActiveCart(user.id);
      expect(cart.restaurantId).toBeNull();
    });

    it('should remove specific item', async () => {
      await addToCart(otherUser.id, { dishId: nonVegDishId, quantity: 1 });
      const cart = await removeFromCart(otherUser.id, nonVegDishId);
      expect(cart.items).toHaveLength(0);
    });

    it('should clear entire cart', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 2 });
      const cart = await clearCart(user.id);
      expect(cart.items).toHaveLength(0);
      expect(cart.total).toBe(0);
      expect(cart.restaurantId).toBeNull();
    });

    it('should validate cart for order placement', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 2 });
      const { cart, profile } = await validateCartForOrder(user.id, (await getOrCreateActiveCart(user.id)).id);
      expect(cart.items).toHaveLength(1);
      expect(profile.diet).toBe('VEG');
    });

    it('should reject empty cart', async () => {
      const cart = await getOrCreateActiveCart(user.id);
      await expect(validateCartForOrder(user.id, cart.id)).rejects.toThrow('Cart is empty');
    });

    it('should re-validate guardrails at preview time', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });
      await expect(validateCartForOrder(user.id, (await getOrCreateActiveCart(user.id)).id)).resolves.toBeDefined();
    });
  });

  describe('Cross-user isolation', () => {
    it('should not allow user1 to see user2 cart items', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });
      await addToCart(otherUser.id, { dishId: nonVegDishId, quantity: 2 });

      const cart1 = await getOrCreateActiveCart(user.id);
      const cart2 = await getOrCreateActiveCart(otherUser.id);

      expect(cart1.items).toHaveLength(1);
      expect(cart1.items[0].dishId).toBe(vegDishId);
      expect(cart2.items).toHaveLength(1);
      expect(cart2.items[0].dishId).toBe(nonVegDishId);
    });

    it('should not allow user1 to modify user2 cart', async () => {
      await addToCart(otherUser.id, { dishId: nonVegDishId, quantity: 1 });
      await expect(updateCartItem(user.id, { dishId: nonVegDishId, quantity: 5 }))
        .rejects.toThrow('Dish not found');
    });
  });

  describe('Delivery ETA', () => {
    it('should calculate ETA based on distance', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });
      const result = await previewOrder(user.id);
      expect(result.etaMinutes).toBeGreaterThan(0);
    });

    it('should include prep time + travel + buffer', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });
      const result = await previewOrder(user.id);
      // At least prep time (15) + buffer (5) = 20
      expect(result.etaMinutes).toBeGreaterThanOrEqual(20);
    });

    it('should use max prep time for multiple items', async () => {
      // Create another VEG dish with different prep time
      const vegDish2 = await testPrisma.dish.create({
        data: {
          id: uniqueId('D'),
          restaurantId,
          name: 'Veg Biryani',
          vegType: 'VEG',
          jainFriendly: true,
          spiceLevel: 2,
          allergens: '[]',
          price: 200,
          prepMinutes: 30, // Longer prep time
          rating: 4.5,
        },
      });

      await addToCart(user.id, { dishId: vegDishId, quantity: 1 }); // 15 min
      await addToCart(user.id, { dishId: vegDish2.id, quantity: 1 }); // 30 min
      const result = await previewOrder(user.id);
      // Should use max prep time (30) + travel + buffer
      expect(result.etaMinutes).toBeGreaterThanOrEqual(35); // 30 + 5 buffer
    });

    it('should fallback to prep+buffer when coordinates are missing', async () => {
      // Create user with zero coordinates
      const zeroCoordUser = await createTestUserWithProfile({
        email: 'zerocoord@example.com',
        diet: 'VEG',
        allergens: [],
        defaultBudget: 1000,
        address: 'Zero Coord',
        lat: 0,
        lng: 0,
      });

      await addToCart(zeroCoordUser.id, { dishId: vegDishId, quantity: 1 });
      const result = await previewOrder(zeroCoordUser.id);
      // Should be prep (15) + buffer (5) = 20
      expect(result.etaMinutes).toBe(20);
    });
  });

  describe('Order Preview & Placement', () => {
    // Create a high-budget user for high-total tests
    let highBudgetUser: Awaited<ReturnType<typeof createTestUserWithProfile>>;

    beforeEach(async () => {
      highBudgetUser = await createTestUserWithProfile({
        email: 'highbudget@example.com',
        diet: 'VEG',
        allergens: [],
        defaultBudget: 5000,
        address: 'High Budget Address',
        lat: 12.9716,
        lng: 77.5946,
      });
    });

    it('should create confirmation for valid cart', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 2 });
      const result = await previewOrder(user.id);

      expect(result.confirmationId).toBeDefined();
      expect(result.total).toBe(300);
      expect(result.etaMinutes).toBeGreaterThan(0);
      expect(result.requiresReconfirmation).toBe(false);
      expect(result.expiresAt).toBeDefined();

      const confirmation = await testPrisma.confirmation.findUnique({
        where: { id: result.confirmationId },
      });
      expect(confirmation).toBeDefined();
      expect(confirmation!.status).toBe('PENDING');
      expect(confirmation!.requiresReconfirmation).toBe(false);
    });

    it('should set requiresReconfirmation for orders > ₹2000', async () => {
      await addToCart(highBudgetUser.id, { dishId: expensiveDishId, quantity: 1 });
      const result = await previewOrder(highBudgetUser.id);

      expect(result.total).toBe(2500);
      expect(result.requiresReconfirmation).toBe(true);
    });

    it('should reject empty cart', async () => {
      await expect(previewOrder(user.id)).rejects.toThrow('Cart is empty');
    });

    it('should reject order exceeding budget', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 4 }); // Total 600 > budget 1000... wait budget is 1000, 4*150=600 < 1000
      // Actually budget is 1000, so need more
      await addToCart(user.id, { dishId: jainDishId, quantity: 4 }); // 4*180=720, still under
      // Need to add expensive dish
      await clearCart(user.id);
      await addToCart(user.id, { dishId: expensiveDishId, quantity: 1 }); // 2500 > 1000
      await expect(previewOrder(user.id)).rejects.toThrow('exceeds budget');
    });

    it('should accept intent-level budget override', async () => {
      await clearCart(user.id);
      await addToCart(user.id, { dishId: vegDishId, quantity: 4 }); // Total 600

      const result = await previewOrder(user.id, { budget: 1500 });
      expect(result.total).toBe(600);
    });

    it('should reject with intent budget also exceeded', async () => {
      await clearCart(user.id);
      await addToCart(user.id, { dishId: vegDishId, quantity: 4 }); // Total 600

      await expect(previewOrder(user.id, { budget: 500 })).rejects.toThrow('exceeds budget');
    });

    it('should place order with valid confirmation', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });
      const preview = await previewOrder(user.id);
      const result = await approveAndPlace(user.id, preview.confirmationId);

      expect(result.orderId).toBeDefined();
      expect(result.status).toBe('PLACED');
      expect(result.total).toBe(150);
      expect(result.etaMinutes).toBeGreaterThan(0);

      const order = await testPrisma.order.findUnique({
        where: { id: result.orderId },
      });
      expect(order).toBeDefined();
      expect(order!.status).toBe('PLACED');
      expect(order!.userId).toBe(user.id);
    });

    it('should reject invalid confirmation ID', async () => {
      await expect(placeOrder(user.id, { confirmationId: '00000000-0000-0000-0000-000000000000' }))
        .rejects.toThrow('Confirmation not found');
    });

    it('should reject confirmation belonging to another user', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });
      const preview = await previewOrder(user.id);
      await approveConfirmation(user.id, preview.confirmationId, { stage: 'INITIAL' });

      await expect(placeOrder(otherUser.id, { confirmationId: preview.confirmationId }))
        .rejects.toThrow('belongs to another user');
    });

    it('should reject expired confirmation', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });
      const preview = await previewOrder(user.id);
      await approveConfirmation(user.id, preview.confirmationId, { stage: 'INITIAL' });

      await testPrisma.confirmation.update({
        where: { id: preview.confirmationId },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });

      await expect(placeOrder(user.id, { confirmationId: preview.confirmationId }))
        .rejects.toThrow('Confirmation has expired');
    });

    it('should reject used confirmation', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });
      const preview = await previewOrder(user.id);

      await testPrisma.confirmation.update({
        where: { id: preview.confirmationId },
        data: { status: 'USED' },
      });

      await expect(placeOrder(user.id, { confirmationId: preview.confirmationId }))
        .rejects.toThrow('Confirmation status is USED');
    });

    it('should require reconfirmation for high-total orders', async () => {
      await addToCart(highBudgetUser.id, { dishId: expensiveDishId, quantity: 1 });
      const preview = await previewOrder(highBudgetUser.id);

      expect(preview.requiresReconfirmation).toBe(true);

      const firstApproval = await approveConfirmation(highBudgetUser.id, preview.confirmationId, { stage: 'INITIAL' });
      expect(firstApproval.requiresSecondApproval).toBe(true);
      await expect(placeOrder(highBudgetUser.id, { confirmationId: preview.confirmationId }))
        .rejects.toThrow('explicit human approval');
    });

    it('should allow placement after fresh preview for high-total', async () => {
      await addToCart(highBudgetUser.id, { dishId: expensiveDishId, quantity: 1 });
      const preview1 = await previewOrder(highBudgetUser.id);
      expect(preview1.requiresReconfirmation).toBe(true);

      const preview2 = await previewOrder(highBudgetUser.id);
      const result = await approveAndPlace(highBudgetUser.id, preview2.confirmationId, true);
      expect(result.orderId).toBeDefined();
      expect(result.total).toBe(2500);
    });

    it('should update confirmation status to USED', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });
      const preview = await previewOrder(user.id);
      await approveAndPlace(user.id, preview.confirmationId);

      const confirmation = await testPrisma.confirmation.findUnique({
        where: { id: preview.confirmationId },
      });
      expect(confirmation!.status).toBe('USED');
    });

    it('should update cart status to ORDERED', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });
      const preview = await previewOrder(user.id);
      await approveAndPlace(user.id, preview.confirmationId);

      const cart = await testPrisma.cart.findFirst({
        where: { userId: user.id },
      });
      expect(cart!.status).toBe('ORDERED');
    });
  });

  describe('Order Tracking', () => {
    it('should return order details', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 2 });
      const preview = await previewOrder(user.id);
      const placed = await approveAndPlace(user.id, preview.confirmationId);

      const tracked = await trackOrder(user.id, placed.orderId);

      expect(tracked.orderId).toBe(placed.orderId);
      expect(tracked.status).toBe('PLACED');
      expect(tracked.total).toBe(300);
      expect(tracked.items).toHaveLength(1);
      expect(tracked.items[0].quantity).toBe(2);
      expect(tracked.restaurant).toBeDefined();
    });

    it('should reject tracking another user order', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });
      const preview = await previewOrder(user.id);
      const placed = await approveAndPlace(user.id, preview.confirmationId);

      await expect(trackOrder(otherUser.id, placed.orderId)).rejects.toThrow('Access denied');
    });

    it('should reject non-existent order', async () => {
      await expect(trackOrder(user.id, '00000000-0000-0000-0000-000000000000'))
        .rejects.toThrow('Order not found');
    });
  });

  describe('Order Cancellation', () => {
    it('should cancel order in PLACED state', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });
      const preview = await previewOrder(user.id);
      const placed = await approveAndPlace(user.id, preview.confirmationId);

      const result = await cancelOrder(user.id, placed.orderId);
      expect(result.status).toBe('CANCELLED');

      const order = await testPrisma.order.findUnique({ where: { id: placed.orderId } });
      expect(order!.status).toBe('CANCELLED');
    });

    it('should cancel order in ACCEPTED state', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });
      const preview = await previewOrder(user.id);
      const placed = await approveAndPlace(user.id, preview.confirmationId);

      await testPrisma.order.update({
        where: { id: placed.orderId },
        data: { status: 'ACCEPTED' },
      });

      const result = await cancelOrder(user.id, placed.orderId);
      expect(result.status).toBe('CANCELLED');
    });

    it('should reject cancellation in PREPARING state', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });
      const preview = await previewOrder(user.id);
      const placed = await approveAndPlace(user.id, preview.confirmationId);

      await testPrisma.order.update({
        where: { id: placed.orderId },
        data: { status: 'PREPARING' },
      });

      await expect(cancelOrder(user.id, placed.orderId))
        .rejects.toThrow('Cannot cancel order in PREPARING state');
    });

    it('should reject cancellation by another user', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });
      const preview = await previewOrder(user.id);
      const placed = await approveAndPlace(user.id, preview.confirmationId);

      await expect(cancelOrder(otherUser.id, placed.orderId)).rejects.toThrow('Access denied');
    });
  });

  describe('Order Lifecycle Simulator', () => {
    afterAll(async () => {
      await stopLifecycleSimulator();
    });

    it('should advance order through lifecycle stages', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });
      const preview = await previewOrder(user.id);
      const placed = await approveAndPlace(user.id, preview.confirmationId);

      // Manually advance through stages - starts at PLACED
      const status1 = await advanceOrderManually(placed.orderId);
      expect(status1).toBe('ACCEPTED');

      const status2 = await advanceOrderManually(placed.orderId);
      expect(status2).toBe('PREPARING');

      const status3 = await advanceOrderManually(placed.orderId);
      expect(status3).toBe('OUT_FOR_DELIVERY');

      const status4 = await advanceOrderManually(placed.orderId);
      expect(status4).toBe('DELIVERED');

      // Should not be able to advance further
      await expect(advanceOrderManually(placed.orderId)).rejects.toThrow('already at final stage');
    });

    it('should not advance cancelled orders', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });
      const preview = await previewOrder(user.id);
      const placed = await approveAndPlace(user.id, preview.confirmationId);

      await cancelOrder(user.id, placed.orderId);

      await expect(advanceOrderManually(placed.orderId)).rejects.toThrow('terminal state');
    });

    it('should not advance delivered orders', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });
      const preview = await previewOrder(user.id);
      const placed = await approveAndPlace(user.id, preview.confirmationId);

      // Advance to DELIVERED
      await advanceOrderManually(placed.orderId); // ACCEPTED
      await advanceOrderManually(placed.orderId); // PREPARING
      await advanceOrderManually(placed.orderId); // OUT_FOR_DELIVERY
      await advanceOrderManually(placed.orderId); // DELIVERED

      await expect(advanceOrderManually(placed.orderId)).rejects.toThrow('already at final stage');
    });
  });
});
