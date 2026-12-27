/**
 * Order Tests
 * Tests preview, confirmation, placement, tracking, cancellation
 */

import { describe, it, expect, beforeEach } from 'vitest';
import bcrypt from 'bcryptjs';
import { testPrisma, createTestUserWithProfile, uniqueId } from './setup';
import { approveConfirmation, previewOrder, placeOrder, trackOrder, cancelOrder } from '../src/orders/service';
import { getOrCreateActiveCart, addToCart } from '../src/carts/service';
import { upsertProfile } from '../src/auth/service';
import { Errors } from '../src/common/errors';

async function approveAndPlace(userId: string, confirmationId: string, highValue = false) {
  await approveConfirmation(userId, confirmationId, { stage: 'INITIAL' });
  if (highValue) await approveConfirmation(userId, confirmationId, { stage: 'HIGH_VALUE' });
  return placeOrder(userId, { confirmationId });
}

describe('Order Service', () => {
  let user: Awaited<ReturnType<typeof createTestUserWithProfile>>;
  let highBudgetUser: Awaited<ReturnType<typeof createTestUserWithProfile>>;
  let vegDishId: string;
  let nonVegDishId: string;
  let expensiveDishId: string;
  let restaurantId: string;

  beforeEach(async () => {
    user = await createTestUserWithProfile({ 
      email: 'ordertest@example.com',
      diet: 'VEG',
      allergens: [],
      defaultBudget: 1000,
      address: 'Order Test Address',
      lat: 12.9716,
      lng: 77.5946,
    });

    // Create user with high budget for high-total tests
    highBudgetUser = await createTestUserWithProfile({ 
      email: 'hightotal@example.com',
      diet: 'VEG',
      allergens: [],
      defaultBudget: 5000,
      address: 'High Total Address',
      lat: 12.9716,
      lng: 77.5946,
    });

    // Create test restaurant
    const restaurant = await testPrisma.restaurant.create({
      data: {
        id: uniqueId('R'),
        name: 'Order Test Restaurant',
        city: 'Bengaluru',
        cuisine: 'Test',
        description: 'Test',
        lat: 12.97,
        lng: 77.59,
        rating: 4.5,
        openHours: '10:00-23:00',
        isOpen: true,
        priceBand: 2,
      },
    });
    restaurantId = restaurant.id;

    // Create test dishes
    const vegDish = await testPrisma.dish.create({
      data: {
        id: uniqueId('D'),
        restaurantId,
        name: 'Veg Biryani',
        vegType: 'VEG',
        jainFriendly: true,
        spiceLevel: 2,
        allergens: '[]',
        price: 300,
        prepMinutes: 20,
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
        price: 400,
        prepMinutes: 25,
        rating: 4.5,
      },
    });
    nonVegDishId = nonVegDish.id;

    // Expensive dish for high-total test
    const expensiveDish = await testPrisma.dish.create({
      data: {
        id: uniqueId('D'),
        restaurantId,
        name: 'Premium Veg Platter',
        vegType: 'VEG',
        jainFriendly: true,
        spiceLevel: 2,
        allergens: '[]',
        price: 2500, // Above 2000 threshold
        prepMinutes: 30,
        rating: 4.8,
      },
    });
    expensiveDishId = expensiveDish.id;
  });

  describe('previewOrder', () => {
    it('should create confirmation for valid cart', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 2 });

      const result = await previewOrder(user.id);

      expect(result.confirmationId).toBeDefined();
      expect(result.total).toBe(600);
      expect(result.etaMinutes).toBeGreaterThan(0);
      expect(result.requiresReconfirmation).toBe(false);
      expect(result.expiresAt).toBeDefined();

      // Verify confirmation in database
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
      await addToCart(user.id, { dishId: vegDishId, quantity: 4 }); // Total 1200 > budget 1000

      await expect(previewOrder(user.id)).rejects.toThrow('exceeds budget');
    });

    it('should accept intent-level budget override', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 4 }); // Total 1200

      // Provide higher budget for this order
      const result = await previewOrder(user.id, { budget: 1500 });
      expect(result.total).toBe(1200);
    });

    it('should reject with intent budget also exceeded', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 4 }); // Total 1200

      await expect(previewOrder(user.id, { budget: 500 })).rejects.toThrow('exceeds budget');
    });

    it('should calculate ETA based on distance', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });

      const result = await previewOrder(user.id);
      expect(result.etaMinutes).toBeGreaterThan(20); // At least prep time + buffer
    });

    it('should allow preview when user city matches restaurant city', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });

      const result = await previewOrder(user.id);
      expect(result.confirmationId).toBeDefined();
    });

    it('should reject preview when user city differs from restaurant city', async () => {
      // Create a Pune restaurant and dish
      const puneRestaurant = await testPrisma.restaurant.create({
        data: {
          id: uniqueId('R'),
          name: 'Pune Test Restaurant',
          city: 'Pune',
          cuisine: 'Test',
          description: 'Test',
          lat: 18.5204,
          lng: 73.8567,
          rating: 4.0,
          openHours: '10:00-23:00',
          isOpen: true,
          priceBand: 2,
        },
      });
      const puneDish = await testPrisma.dish.create({
        data: {
          id: uniqueId('D'),
          restaurantId: puneRestaurant.id,
          name: 'Pune Dish',
          vegType: 'VEG',
          jainFriendly: true,
          spiceLevel: 1,
          allergens: '[]',
          price: 200,
          prepMinutes: 15,
          rating: 4.0,
        },
      });

      // User is in Bengaluru (default city from setup), dish is in Pune
      await addToCart(user.id, { dishId: puneDish.id, quantity: 1 });

      await expect(previewOrder(user.id)).rejects.toThrow();
    });

    it('should handle case and whitespace differences in city comparison', async () => {
      // Create a restaurant with 'BENGALURU' (uppercase) and '  Bengaluru  ' (padded)
      const restaurantUpper = await testPrisma.restaurant.create({
        data: {
          id: uniqueId('R'),
          name: 'Upper Case Restaurant',
          city: 'BENGALURU',
          cuisine: 'Test',
          description: 'Test',
          lat: 12.97,
          lng: 77.59,
          rating: 4.5,
          openHours: '10:00-23:00',
          isOpen: true,
          priceBand: 2,
        },
      });
      const dishUpper = await testPrisma.dish.create({
        data: {
          id: uniqueId('D'),
          restaurantId: restaurantUpper.id,
          name: 'Upper Dish',
          vegType: 'VEG',
          jainFriendly: true,
          spiceLevel: 1,
          allergens: '[]',
          price: 200,
          prepMinutes: 15,
          rating: 4.0,
        },
      });

      // User city is 'Bengaluru' (default), restaurant city is 'BENGALURU' - should match
      await addToCart(user.id, { dishId: dishUpper.id, quantity: 1 });
      const result = await previewOrder(user.id);
      expect(result.confirmationId).toBeDefined();
    });

    it('should reject preview when user city is missing', async () => {
      // Create a user with empty city
      const userNoCity = await testPrisma.user.create({
        data: {
          email: `nocity-${Date.now()}@test.com`,
          passwordHash: await bcrypt.hash('testpass123', 12),
          profile: {
            create: {
              address: 'No City Address',
              city: '',
              lat: 12.9716,
              lng: 77.5946,
              diet: 'VEG',
              allergens: '[]',
              defaultBudget: null,
            },
          },
        },
      });

      await addToCart(userNoCity.id, { dishId: vegDishId, quantity: 1 });

      await expect(previewOrder(userNoCity.id)).rejects.toThrow();
    });

    it('should reject preview when restaurant city is missing', async () => {
      // Create a restaurant with empty city
      const restaurantNoCity = await testPrisma.restaurant.create({
        data: {
          id: uniqueId('R'),
          name: 'No City Restaurant',
          city: '',
          cuisine: 'Test',
          description: 'Test',
          lat: 12.97,
          lng: 77.59,
          rating: 4.5,
          openHours: '10:00-23:00',
          isOpen: true,
          priceBand: 2,
        },
      });
      const dishNoCity = await testPrisma.dish.create({
        data: {
          id: uniqueId('D'),
          restaurantId: restaurantNoCity.id,
          name: 'No City Dish',
          vegType: 'VEG',
          jainFriendly: true,
          spiceLevel: 1,
          allergens: '[]',
          price: 200,
          prepMinutes: 15,
          rating: 4.0,
        },
      });

      await addToCart(user.id, { dishId: dishNoCity.id, quantity: 1 });

      await expect(previewOrder(user.id)).rejects.toThrow();
    });

    it('should update cart status to PREVIEWED', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });
      await previewOrder(user.id);

      const cart = await testPrisma.cart.findFirst({
        where: { userId: user.id, status: 'PREVIEWED' },
      });
      expect(cart).toBeDefined();
    });

    it('should preview a ₹514 cart with valid profile address', async () => {
      // R001 Chaat Hub 1 in Bengaluru: D0013 Idli Sambar ₹286 + D0010 Lemon Rice ₹228 = ₹514
      const r001 = await testPrisma.restaurant.create({
        data: {
          id: 'R001-test',
          name: 'Chaat Hub 1',
          city: 'Bengaluru',
          cuisine: 'South Indian',
          description: 'South Indian favourites in Bengaluru',
          lat: 13.04221,
          lng: 77.61355,
          rating: 4.7,
          openHours: '10:00-23:00',
          isOpen: true,
          priceBand: 2,
        },
      });
      const d0013 = await testPrisma.dish.create({
        data: {
          id: 'D0013-test',
          restaurantId: r001.id,
          name: 'Idli Sambar (Regular)',
          vegType: 'VEG',
          jainFriendly: true,
          spiceLevel: 0,
          allergens: '[]',
          price: 286,
          prepMinutes: 12,
          rating: 4.2,
        },
      });
      const d0010 = await testPrisma.dish.create({
        data: {
          id: 'D0010-test',
          restaurantId: r001.id,
          name: 'Lemon Rice (Regular)',
          vegType: 'VEG',
          jainFriendly: true,
          spiceLevel: 2,
          allergens: JSON.stringify(['peanut']),
          price: 228,
          prepMinutes: 25,
          rating: 3.9,
        },
      });

      await addToCart(user.id, { dishId: d0013.id, quantity: 1 });
      await addToCart(user.id, { dishId: d0010.id, quantity: 1 });

      const result = await previewOrder(user.id);

      expect(result.confirmationId).toBeDefined();
      expect(result.total).toBe(514);
      expect(result.requiresReconfirmation).toBe(false);
      expect(result.deliveryAddress).toBe('Order Test Address');
      expect(result.restaurant.name).toBe('Chaat Hub 1');

      // Verify confirmation persisted in database
      const confirmation = await testPrisma.confirmation.findUnique({
        where: { id: result.confirmationId },
      });
      expect(confirmation).toBeDefined();
      expect(confirmation!.status).toBe('PENDING');
      const snapshot = JSON.parse(confirmation!.cartSnapshot);
      expect(snapshot.total).toBe(514);
    });

    it('should preview with optional budget covering ₹514 cart', async () => {
      const r001 = await testPrisma.restaurant.create({
        data: {
          id: 'R001-budget-test',
          name: 'Chaat Hub 1',
          city: 'Bengaluru',
          cuisine: 'South Indian',
          description: 'South Indian favourites',
          lat: 13.04221,
          lng: 77.61355,
          rating: 4.7,
          openHours: '10:00-23:00',
          isOpen: true,
          priceBand: 2,
        },
      });
      const d0013 = await testPrisma.dish.create({
        data: {
          id: 'D0013-budget-test',
          restaurantId: r001.id,
          name: 'Idli Sambar (Regular)',
          vegType: 'VEG',
          jainFriendly: true,
          spiceLevel: 0,
          allergens: '[]',
          price: 286,
          prepMinutes: 12,
          rating: 4.2,
        },
      });
      const d0010 = await testPrisma.dish.create({
        data: {
          id: 'D0010-budget-test',
          restaurantId: r001.id,
          name: 'Lemon Rice (Regular)',
          vegType: 'VEG',
          jainFriendly: true,
          spiceLevel: 2,
          allergens: '[]',
          price: 228,
          prepMinutes: 25,
          rating: 3.9,
        },
      });

      await addToCart(user.id, { dishId: d0013.id, quantity: 1 });
      await addToCart(user.id, { dishId: d0010.id, quantity: 1 });

      // Budget covers ₹514
      const result = await previewOrder(user.id, { budget: 1000 });
      expect(result.total).toBe(514);

      // Budget below ₹514 should fail
      await expect(previewOrder(user.id, { budget: 400 })).rejects.toThrow('exceeds budget');
    });

    it('should reject preview when profile address/city is missing (not yet saved)', async () => {
      // User with address but empty city - simulates address not yet saved to profile
      const userNoCity = await testPrisma.user.create({
        data: {
          email: `nocity-${Date.now()}@test.com`,
          passwordHash: await bcrypt.hash('testpass123', 12),
          profile: {
            create: {
              address: 'Jayangar 4th Block, Bangalore',
              city: '',
              lat: 12.9716,
              lng: 77.5946,
              diet: 'VEG',
              allergens: '[]',
              defaultBudget: null,
            },
          },
        },
      });

      await addToCart(userNoCity.id, { dishId: vegDishId, quantity: 1 });

      await expect(previewOrder(userNoCity.id)).rejects.toThrow();
    });

    it('should succeed after saving delivery address to profile (conversational flow)', async () => {
      // User with no meaningful address in profile - simulates address supplied in chat but not saved
      const userNoAddr = await testPrisma.user.create({
        data: {
          email: `noaddr-${Date.now()}@test.com`,
          passwordHash: await bcrypt.hash('testpass123', 12),
          profile: {
            create: {
              address: '',
              city: '',
              lat: 0,
              lng: 0,
              diet: 'VEG',
              allergens: '[]',
              defaultBudget: null,
            },
          },
        },
      });

      const r001 = await testPrisma.restaurant.create({
        data: {
          id: 'R001-addr-test',
          name: 'Chaat Hub 1',
          city: 'Bengaluru',
          cuisine: 'South Indian',
          description: 'South Indian favourites',
          lat: 13.04221,
          lng: 77.61355,
          rating: 4.7,
          openHours: '10:00-23:00',
          isOpen: true,
          priceBand: 2,
        },
      });
      const dish = await testPrisma.dish.create({
        data: {
          id: 'D-test-addr',
          restaurantId: r001.id,
          name: 'Test Dish',
          vegType: 'VEG',
          jainFriendly: true,
          spiceLevel: 0,
          allergens: '[]',
          price: 300,
          prepMinutes: 20,
          rating: 4.5,
        },
      });

      await addToCart(userNoAddr.id, { dishId: dish.id, quantity: 1 });

      // Preview should fail before address is saved
      await expect(previewOrder(userNoAddr.id)).rejects.toThrow();

      // Simulate agent saving the address supplied in chat (with user consent)
      await upsertProfile(userNoAddr.id, {
        address: 'Jayangar 4th Block near bus stop of Jayangar, Bangalore',
        city: 'Bengaluru',
        lat: 12.9716,
        lng: 77.5946,
      });

      // Preview should now succeed
      const result = await previewOrder(userNoAddr.id);
      expect(result.confirmationId).toBeDefined();
      expect(result.total).toBe(300);
      expect(result.deliveryAddress).toBe('Jayangar 4th Block near bus stop of Jayangar, Bangalore');
    });

    it('should not place an order during preview (creates confirmation only)', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });

      const result = await previewOrder(user.id);

      // Confirmation should exist but no order should be placed
      const order = await testPrisma.order.findFirst({
        where: { userId: user.id },
      });
      expect(order).toBeNull();

      const confirmation = await testPrisma.confirmation.findUnique({
        where: { id: result.confirmationId },
      });
      expect(confirmation).toBeDefined();
      expect(confirmation!.status).toBe('PENDING');
    });
  });

  describe('placeOrder', () => {
    it('should place order with valid confirmation', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });
      const preview = await previewOrder(user.id);

      const result = await approveAndPlace(user.id, preview.confirmationId);

      expect(result.orderId).toBeDefined();
      expect(result.status).toBe('PLACED');
      expect(result.total).toBe(300);
      expect(result.etaMinutes).toBeGreaterThan(0);

      // Verify order in database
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
      const otherUser = await createTestUserWithProfile({ 
        email: 'other@example.com',
        diet: 'VEG',
        address: 'Other',
        lat: 12.9,
        lng: 77.5,
      });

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

      // Manually expire confirmation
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

      // Mark as used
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

      // Fresh preview (simulating user reconfirming)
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

  describe('trackOrder', () => {
    it('should return order details', async () => {
      await addToCart(user.id, { dishId: vegDishId, quantity: 2 });
      const preview = await previewOrder(user.id);
      const placed = await approveAndPlace(user.id, preview.confirmationId);

      const tracked = await trackOrder(user.id, placed.orderId);

      expect(tracked.orderId).toBe(placed.orderId);
      expect(tracked.status).toBe('PLACED');
      expect(tracked.total).toBe(600);
      expect(tracked.items).toHaveLength(1);
      expect(tracked.items[0].quantity).toBe(2);
      expect(tracked.restaurant).toBeDefined();
    });

    it('should reject tracking another user order', async () => {
      const otherUser = await createTestUserWithProfile({ 
        email: 'trackother@example.com',
        diet: 'VEG',
        address: 'Other',
        lat: 12.9,
        lng: 77.5,
      });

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

  describe('cancelOrder', () => {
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

      // Manually set to ACCEPTED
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
      const otherUser = await createTestUserWithProfile({ 
        email: 'cancelother@example.com',
        diet: 'VEG',
        address: 'Other',
        lat: 12.9,
        lng: 77.5,
      });

      await addToCart(user.id, { dishId: vegDishId, quantity: 1 });
      const preview = await previewOrder(user.id);
      const placed = await approveAndPlace(user.id, preview.confirmationId);

      await expect(cancelOrder(otherUser.id, placed.orderId)).rejects.toThrow('Access denied');
    });
  });
});
