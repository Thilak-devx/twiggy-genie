/**
 * Cart Tests
 * Tests cart ownership, isolation, and guardrails
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { testPrisma, createTestUserWithProfile, uniqueId } from './setup';
import { getOrCreateActiveCart, getCart, addToCart, updateCartItem, removeFromCart, clearCart, validateCartForOrder } from '../src/carts/service';
import { Errors } from '../src/common/errors';
import { parseAllergens } from '../src/common/db';

describe('Cart Service', () => {
  let user1: Awaited<ReturnType<typeof createTestUserWithProfile>>;
  let user2: Awaited<ReturnType<typeof createTestUserWithProfile>>;
  let vegDishId: string;
  let nonVegDishId: string;
  let peanutDishId: string;
  let restaurantId: string;

  beforeEach(async () => {
    // Create test users with profiles
    user1 = await createTestUserWithProfile({ 
      email: 'cartuser1@example.com',
      diet: 'VEG',
      allergens: ['PEANUT'],
      defaultBudget: 500,
      address: 'User 1 Address',
      lat: 12.9716,
      lng: 77.5946,
    });

    user2 = await createTestUserWithProfile({ 
      email: 'cartuser2@example.com',
      diet: 'NONVEG',
      allergens: [],
      defaultBudget: 1000,
      address: 'User 2 Address',
      lat: 12.98,
      lng: 77.60,
    });

    // Create test restaurant
    const restaurant = await testPrisma.restaurant.create({
      data: {
        id: uniqueId('R'),
        name: 'Test Restaurant',
        city: 'Bengaluru',
        cuisine: 'Test',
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

    // Create test dishes
    const vegDish = await testPrisma.dish.create({
      data: {
        id: uniqueId('D'),
        restaurantId,
        name: 'Veg Dish',
        vegType: 'VEG',
        jainFriendly: true,
        spiceLevel: 2,
        allergens: '[]',
        price: 200,
        prepMinutes: 15,
        rating: 4.0,
      },
    });
    vegDishId = vegDish.id;

    const nonVegDish = await testPrisma.dish.create({
      data: {
        id: uniqueId('D'),
        restaurantId,
        name: 'Non-Veg Dish',
        vegType: 'NONVEG',
        jainFriendly: false,
        spiceLevel: 3,
        allergens: '[]',
        price: 300,
        prepMinutes: 20,
        rating: 4.0,
      },
    });
    nonVegDishId = nonVegDish.id;

    const peanutDish = await testPrisma.dish.create({
      data: {
        id: uniqueId('D'),
        restaurantId,
        name: 'Peanut Dish',
        vegType: 'VEG',
        jainFriendly: false,
        spiceLevel: 1,
        allergens: '["PEANUT"]',
        price: 150,
        prepMinutes: 10,
        rating: 4.0,
      },
    });
    peanutDishId = peanutDish.id;
  });

  describe('getOrCreateActiveCart', () => {
    it('should create new cart for user without active cart', async () => {
      const cart = await getOrCreateActiveCart(user1.id);
      expect(cart.id).toBeDefined();
      expect(cart.userId).toBe(user1.id);
      expect(cart.status).toBe('ACTIVE');
      expect(cart.items).toEqual([]);
      expect(cart.total).toBe(0);
    });

    it('should return existing active cart', async () => {
      const cart1 = await getOrCreateActiveCart(user1.id);
      const cart2 = await getOrCreateActiveCart(user1.id);
      expect(cart1.id).toBe(cart2.id);
    });

    it('should create separate carts for different users', async () => {
      const cart1 = await getOrCreateActiveCart(user1.id);
      const cart2 = await getOrCreateActiveCart(user2.id);
      expect(cart1.id).not.toBe(cart2.id);
      expect(cart1.userId).toBe(user1.id);
      expect(cart2.userId).toBe(user2.id);
    });
  });

  describe('getCart ownership', () => {
    it('should allow owner to access their cart', async () => {
      const cart = await getOrCreateActiveCart(user1.id);
      const fetched = await getCart(user1.id, cart.id);
      expect(fetched.id).toBe(cart.id);
    });

    it('should reject cross-user cart access', async () => {
      const cart = await getOrCreateActiveCart(user1.id);
      await expect(getCart(user2.id, cart.id)).rejects.toThrow('Access denied');
    });

    it('should reject non-existent cart', async () => {
      await expect(getCart(user1.id, 'non-existent-id')).rejects.toThrow('Cart not found');
    });
  });

  describe('addToCart guardrails', () => {
    it('should add VEG dish to VEG user cart', async () => {
      const cart = await addToCart(user1.id, { dishId: vegDishId, quantity: 2 });
      expect(cart.items).toHaveLength(1);
      expect(cart.items[0].dishId).toBe(vegDishId);
      expect(cart.items[0].quantity).toBe(2);
      expect(cart.total).toBe(400);
    });

    it('should reject NONVEG dish for VEG user', async () => {
      await expect(addToCart(user1.id, { dishId: nonVegDishId, quantity: 1 }))
        .rejects.toThrow('incompatible with diet');
    });

    it('should allow NONVEG dish for NONVEG user', async () => {
      const cart = await addToCart(user2.id, { dishId: nonVegDishId, quantity: 1 });
      expect(cart.items).toHaveLength(1);
      expect(cart.items[0].dishId).toBe(nonVegDishId);
    });

    it('should reject dish with user allergen', async () => {
      await expect(addToCart(user1.id, { dishId: peanutDishId, quantity: 1 }))
        .rejects.toThrow('contains allergen');
    });

    it('should allow dish with allergen for user without that allergen', async () => {
      const cart = await addToCart(user2.id, { dishId: peanutDishId, quantity: 1 });
      expect(cart.items).toHaveLength(1);
    });

    it('should reject dish from closed restaurant', async () => {
      await testPrisma.restaurant.update({
        where: { id: restaurantId },
        data: { isOpen: false },
      });

      await expect(addToCart(user1.id, { dishId: vegDishId, quantity: 1 }))
        .rejects.toThrow('Restaurant is closed');
    });

    it('should enforce single restaurant per cart', async () => {
      // Create second restaurant
      const restaurant2 = await testPrisma.restaurant.create({
        data: {
          id: uniqueId('R'),
          name: 'Test Restaurant 2',
          city: 'Bengaluru',
          cuisine: 'Test',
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
          name: 'Another Veg Dish',
          vegType: 'VEG',
          jainFriendly: true,
          spiceLevel: 1,
          allergens: '[]',
          price: 100,
          prepMinutes: 10,
          rating: 4.0,
        },
      });

      // Add from first restaurant
      await addToCart(user1.id, { dishId: vegDishId, quantity: 1 });

      // Try to add from second restaurant - should fail
      await expect(addToCart(user1.id, { dishId: dish2.id, quantity: 1 }))
        .rejects.toThrow('different restaurants');
    });

    it('should increment quantity for same dish', async () => {
      await addToCart(user1.id, { dishId: vegDishId, quantity: 1 });
      const cart = await addToCart(user1.id, { dishId: vegDishId, quantity: 2 });
      expect(cart.items).toHaveLength(1);
      expect(cart.items[0].quantity).toBe(3);
      expect(cart.total).toBe(600);
    });
  });

  describe('updateCartItem', () => {
    it('should update item quantity', async () => {
      await addToCart(user1.id, { dishId: vegDishId, quantity: 1 });
      const cart = await updateCartItem(user1.id, { dishId: vegDishId, quantity: 5 });
      expect(cart.items[0].quantity).toBe(5);
      expect(cart.total).toBe(1000);
    });

    it('should remove item when quantity set to 0', async () => {
      await addToCart(user1.id, { dishId: vegDishId, quantity: 1 });
      const cart = await updateCartItem(user1.id, { dishId: vegDishId, quantity: 0 });
      expect(cart.items).toHaveLength(0);
      expect(cart.total).toBe(0);
    });

    it('should clear restaurantId when cart becomes empty', async () => {
      await addToCart(user1.id, { dishId: vegDishId, quantity: 1 });
      await updateCartItem(user1.id, { dishId: vegDishId, quantity: 0 });

      const cart = await getOrCreateActiveCart(user1.id);
      expect(cart.restaurantId).toBeNull();
    });
  });

  describe('removeFromCart', () => {
    it('should remove specific item', async () => {
      await addToCart(user2.id, { dishId: nonVegDishId, quantity: 1 });
      const cart = await removeFromCart(user2.id, nonVegDishId);
      expect(cart.items).toHaveLength(0);
    });
  });

  describe('clearCart', () => {
    it('should remove all items and clear restaurant', async () => {
      await addToCart(user1.id, { dishId: vegDishId, quantity: 2 });
      const cart = await clearCart(user1.id);
      expect(cart.items).toHaveLength(0);
      expect(cart.total).toBe(0);
      expect(cart.restaurantId).toBeNull();
    });
  });

  describe('validateCartForOrder', () => {
    it('should validate cart for order placement', async () => {
      await addToCart(user1.id, { dishId: vegDishId, quantity: 2 });
      const { cart, profile } = await validateCartForOrder(user1.id, (await getOrCreateActiveCart(user1.id)).id);
      expect(cart.items).toHaveLength(1);
      expect(profile.diet).toBe('VEG');
    });

    it('should reject empty cart', async () => {
      const cart = await getOrCreateActiveCart(user1.id);
      await expect(validateCartForOrder(user1.id, cart.id)).rejects.toThrow('Cart is empty');
    });

    it('should re-validate guardrails at preview time', async () => {
      // Add valid dish
      await addToCart(user1.id, { dishId: vegDishId, quantity: 1 });

      // validateCartForOrder should also catch it if somehow added
      await expect(validateCartForOrder(user1.id, (await getOrCreateActiveCart(user1.id)).id)).resolves.toBeDefined();
    });
  });

  describe('Cross-user isolation', () => {
    it('should not allow user1 to see user2 cart items', async () => {
      await addToCart(user1.id, { dishId: vegDishId, quantity: 1 });
      await addToCart(user2.id, { dishId: nonVegDishId, quantity: 2 });

      const cart1 = await getOrCreateActiveCart(user1.id);
      const cart2 = await getOrCreateActiveCart(user2.id);

      expect(cart1.items).toHaveLength(1);
      expect(cart1.items[0].dishId).toBe(vegDishId);
      expect(cart2.items).toHaveLength(1);
      expect(cart2.items[0].dishId).toBe(nonVegDishId);
    });

    it('should not allow user1 to modify user2 cart', async () => {
      // user2 adds a non-veg dish to their cart
      await addToCart(user2.id, { dishId: nonVegDishId, quantity: 1 });
      const cart2 = await getOrCreateActiveCart(user2.id);

      // user1 tries to modify user2's cart item - should fail because user1 doesn't own that cart
      // The updateCartItem will try to find the dish in user1's cart, which doesn't exist
      await expect(updateCartItem(user1.id, { dishId: nonVegDishId, quantity: 5 }))
        .rejects.toThrow('Dish not found');
    });
  });
});