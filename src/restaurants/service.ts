/**
 * Restaurant Service
 * Search and menu operations
 * Handles JSON serialization for SQLite compatibility
 */

import prisma from '../common/prisma';
import { Errors } from '../common/errors';
import { RestaurantSearchInput } from '../common/validation';
import { parseAllergens, parseVegType, parseDiet, VegType, Allergen } from '../common/db';

export interface RestaurantSummary {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  price_band: number;
  rating: number;
  display_description: string;
}

export interface DishSummary {
  id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: Allergen[];
  price: number;
  prep_minutes: number;
  rating: number;
}

const CANONICAL_SEARCH_CITIES = [
  'Bengaluru',
  'Chennai',
  'Delhi',
  'Hyderabad',
  'Mumbai',
  'Pune',
] as const;

const CITY_ALIASES = new Map<string, string>([
  ['bangalore', 'Bengaluru'],
]);

export function normalizeRestaurantCity(city: string): string {
  const trimmed = city.trim();
  const key = trimmed.toLocaleLowerCase('en-IN');
  const alias = CITY_ALIASES.get(key);
  if (alias) return alias;

  return CANONICAL_SEARCH_CITIES.find((canonical) => canonical.toLocaleLowerCase('en-IN') === key)
    ?? trimmed;
}

/**
 * Search restaurants with filters
 * City input is trimmed and normalized to the dataset's canonical city names
 * before querying, keeping behavior consistent across SQLite and PostgreSQL.
 */
export async function searchRestaurants(filters: { city?: string; cuisine?: string; priceBand?: number; isOpen?: boolean; limit?: number; offset?: number }): Promise<{ restaurants: any[]; total: number; limit: number; offset: number }> {
  const { city, cuisine, priceBand, isOpen, limit = 20, offset = 0 } = filters;
  const isOpenFilter = isOpen ?? true;

  const where: any = {};

  const normalizedCity = city?.trim();
  if (normalizedCity) {
    where.city = normalizeRestaurantCity(normalizedCity);
  }
  if (cuisine) {
    where.cuisine = cuisine; // Exact match - dataset uses consistent casing
  }
  if (priceBand) {
    where.priceBand = priceBand;
  }
  where.isOpen = isOpenFilter;

  const [restaurants, total] = await Promise.all([
    prisma.restaurant.findMany({
      where,
      take: limit,
      skip: offset,
      orderBy: [{ rating: 'desc' }, { name: 'asc' }],
      select: {
        id: true,
        name: true,
        city: true,
        cuisine: true,
        priceBand: true,
        rating: true,
        description: true,
      },
    }),
    prisma.restaurant.count({ where }),
  ]);

  return {
    restaurants: restaurants.map(r => ({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      price_band: r.priceBand,
      rating: r.rating,
      display_description: r.description, // Opaque display string
    })),
    total,
    limit,
    offset,
  };
}

/**
 * Get menu for a restaurant
 */
export async function getMenu(restaurantId: string) {
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: restaurantId },
  });

  if (!restaurant) {
    throw Errors.restaurantNotFound(restaurantId);
  }

  if (!restaurant.isOpen) {
    throw Errors.restaurantClosed(restaurantId, restaurant.name);
  }

  const dishes = await prisma.dish.findMany({
    where: { restaurantId },
    orderBy: [{ name: 'asc' }],
    select: {
      id: true,
      name: true,
      vegType: true,
      jainFriendly: true,
      spiceLevel: true,
      allergens: true,
      price: true,
      prepMinutes: true,
      rating: true,
    },
  });

  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      isOpen: restaurant.isOpen,
    },
    dishes: dishes.map(d => ({
      id: d.id,
      name: d.name,
      veg_type: parseVegType(d.vegType),
      jain_friendly: d.jainFriendly,
      spice_level: d.spiceLevel,
      allergens: parseAllergens(d.allergens),
      price: d.price,
      prep_minutes: d.prepMinutes,
      rating: d.rating,
    })),
  };
}

/**
 * Get restaurant by ID (for internal use)
 */
export async function getRestaurantById(restaurantId: string) {
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: restaurantId },
  });

  if (!restaurant) {
    throw Errors.restaurantNotFound(restaurantId);
  }

  return restaurant;
}
