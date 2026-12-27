/**
 * Restaurant Service Tests
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { testPrisma } from './setup';
import { searchRestaurants, getMenu } from '../src/restaurants/service';
import { Errors } from '../src/common/errors';

describe('Restaurant Service', () => {
  beforeEach(async () => {
    // Create test restaurants
    await testPrisma.restaurant.createMany({
      data: [
        {
          id: 'R900',
          name: 'Veg Palace',
          city: 'Bengaluru',
          cuisine: 'South Indian',
          description: 'Best veg food',
          lat: 12.97,
          lng: 77.59,
          rating: 4.5,
          openHours: '10:00-23:00',
          isOpen: true,
          priceBand: 2,
        },
        {
          id: 'R901',
          name: 'Meat House',
          city: 'Bengaluru',
          cuisine: 'North Indian',
          description: 'Best meat food',
          lat: 12.98,
          lng: 77.60,
          rating: 4.2,
          openHours: '10:00-23:00',
          isOpen: true,
          priceBand: 3,
        },
        {
          id: 'R902',
          name: 'Closed Cafe',
          city: 'Mumbai',
          cuisine: 'Cafe',
          description: 'Closed for renovation',
          lat: 19.07,
          lng: 72.87,
          rating: 3.8,
          openHours: '10:00-23:00',
          isOpen: false,
          priceBand: 1,
        },
      ],
    });
  });

  describe('searchRestaurants', () => {
    it('should return all open restaurants by default', async () => {
      const result = await searchRestaurants({});
      expect(result.restaurants).toHaveLength(2); // Only open ones
      expect(result.restaurants.every(r => r.id !== 'R902')).toBe(true);
    });

    it('should filter by city', async () => {
      const result = await searchRestaurants({ city: 'Bengaluru' });
      expect(result.restaurants).toHaveLength(2);
      expect(result.restaurants.every(r => r.city === 'Bengaluru')).toBe(true);
    });

    it('returns the same Bengaluru restaurants for the Bangalore alias', async () => {
      const canonical = await searchRestaurants({ city: 'Bengaluru' });
      const alias = await searchRestaurants({ city: 'Bangalore' });
      expect(alias).toEqual(canonical);
    });

    it('matches canonical city names case-insensitively', async () => {
      const canonical = await searchRestaurants({ city: 'Bengaluru' });
      const lowercase = await searchRestaurants({ city: 'bengaluru' });
      expect(lowercase).toEqual(canonical);
    });

    it('trims whitespace around city names', async () => {
      const canonical = await searchRestaurants({ city: 'Bengaluru' });
      const padded = await searchRestaurants({ city: '  Bengaluru  ' });
      expect(padded).toEqual(canonical);
    });

    it('does not map Mysore or unknown city names to another city', async () => {
      const mysore = await searchRestaurants({ city: 'Mysore' });
      const mysuru = await searchRestaurants({ city: 'Mysuru' });
      const unknown = await searchRestaurants({ city: 'Not A Dataset City' });

      expect(mysore).toMatchObject({ restaurants: [], total: 0 });
      expect(mysuru).toMatchObject({ restaurants: [], total: 0 });
      expect(unknown).toMatchObject({ restaurants: [], total: 0 });
    });

    it('preserves open-state filtering after city normalization', async () => {
      await testPrisma.restaurant.create({
        data: {
          id: 'R903',
          name: 'Closed Bengaluru Cafe',
          city: 'Bengaluru',
          cuisine: 'Cafe',
          description: 'Closed test restaurant',
          lat: 12.97,
          lng: 77.59,
          rating: 3.9,
          openHours: '10:00-23:00',
          isOpen: false,
          priceBand: 1,
        },
      });

      const result = await searchRestaurants({ city: ' Bangalore ', isOpen: false });
      expect(result.total).toBe(1);
      expect(result.restaurants.map((restaurant) => restaurant.id)).toEqual(['R903']);
    });

    it('should filter by cuisine', async () => {
      const result = await searchRestaurants({ cuisine: 'South Indian' });
      expect(result.restaurants).toHaveLength(1);
      expect(result.restaurants[0].name).toBe('Veg Palace');
    });

    it('should filter by price band', async () => {
      const result = await searchRestaurants({ priceBand: 3 });
      expect(result.restaurants).toHaveLength(1);
      expect(result.restaurants[0].price_band).toBe(3);
    });

    it('should include closed restaurants when isOpen=false', async () => {
      const result = await searchRestaurants({ isOpen: false });
      expect(result.restaurants).toHaveLength(1);
      expect(result.restaurants[0].id).toBe('R902');
    });

    it('should respect pagination', async () => {
      const result = await searchRestaurants({ limit: 1, offset: 0 });
      expect(result.restaurants).toHaveLength(1);
      expect(result.limit).toBe(1);
      expect(result.offset).toBe(0);
      expect(result.total).toBe(2);
    });

    it('should sort by rating descending', async () => {
      const result = await searchRestaurants({ city: 'Bengaluru' });
      expect(result.restaurants[0].rating).toBeGreaterThanOrEqual(result.restaurants[1].rating);
    });

    it('should return display_description as opaque string', async () => {
      const result = await searchRestaurants({ city: 'Bengaluru' });
      expect(result.restaurants[0].display_description).toBeDefined();
      expect(typeof result.restaurants[0].display_description).toBe('string');
    });
  });

  describe('getMenu', () => {
    let restaurantId: string;

    beforeEach(async () => {
      const restaurant = await testPrisma.restaurant.findFirst({
        where: { id: 'R900' },
      });
      restaurantId = restaurant!.id;

      // Create dishes for restaurant
      await testPrisma.dish.createMany({
        data: [
          {
            id: 'D9001',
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
          {
            id: 'D9002',
            restaurantId,
            name: 'Chicken Curry',
            vegType: 'NONVEG',
            jainFriendly: false,
            spiceLevel: 3,
            allergens: '[]',
            price: 250,
            prepMinutes: 20,
            rating: 4.3,
          },
          {
            id: 'D9003',
            restaurantId,
            name: 'Paneer Butter Masala',
            vegType: 'VEG',
            jainFriendly: false,
            spiceLevel: 2,
            allergens: '["DAIRY","TREE_NUT"]',
            price: 200,
            prepMinutes: 18,
            rating: 4.7,
          },
        ],
      });
    });

    it('should return restaurant info and dishes', async () => {
      const result = await getMenu(restaurantId);
      expect(result.restaurant.id).toBe(restaurantId);
      expect(result.restaurant.name).toBe('Veg Palace');
      expect(result.restaurant.isOpen).toBe(true);
      expect(result.dishes).toHaveLength(3);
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
      const paneerDish = result.dishes.find(d => d.name === 'Paneer Butter Masala');
      expect(paneerDish).toBeDefined();
      expect(paneerDish!.allergens).toContain('DAIRY');
      expect(paneerDish!.allergens).toContain('TREE_NUT');
    });

    it('should not include description in dish response', async () => {
      const result = await getMenu(restaurantId);
      expect(result.dishes[0]).not.toHaveProperty('description');
    });

    it('should throw for non-existent restaurant', async () => {
      await expect(getMenu('R999')).rejects.toThrow('Restaurant not found');
    });
  });
});
