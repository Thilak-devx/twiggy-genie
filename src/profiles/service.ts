/**
 * Profile Service
 * Manages user profiles with dietary preferences, allergens, and budget
 * Handles JSON serialization for SQLite compatibility
 */

import prisma from '../common/prisma';
import { Errors } from '../common/errors';
import { ProfileCreateInput, ProfileUpdateInput } from '../common/validation';
import { parseAllergens, stringifyAllergens, parseDiet, parseVegType, checkDietCompatibility, checkAllergenConflict, checkBudget, Diet, Allergen, VegType } from '../common/db';

export interface ProfileData {
  id: string;
  userId: string;
  address: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: Allergen[];
  defaultBudget: number | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Create a new profile for a user
 */
export async function createProfile(userId: string, input: ProfileCreateInput): Promise<ProfileData> {
  const existing = await prisma.profile.findUnique({ where: { userId } });
  if (existing) {
    throw Errors.validationError('Profile already exists for this user', { userId });
  }

  const profile = await prisma.profile.create({
    data: {
      userId,
      address: input.address,
      lat: input.lat,
      lng: input.lng,
      diet: input.diet ?? 'VEG',
      allergens: stringifyAllergens((input.allergens as Allergen[]) ?? []),
      defaultBudget: input.defaultBudget ?? null,
    },
  });

  return {
    ...profile,
    diet: parseDiet(profile.diet),
    allergens: parseAllergens(profile.allergens),
  };
}

/**
 * Get profile by user ID
 */
export async function getProfile(userId: string): Promise<ProfileData> {
  const profile = await prisma.profile.findUnique({
    where: { userId },
  });

  if (!profile) {
    throw Errors.profileNotFound(userId);
  }

  return {
    ...profile,
    diet: parseDiet(profile.diet),
    allergens: parseAllergens(profile.allergens),
  };
}

/**
 * Update profile (partial update)
 */
export async function updateProfile(userId: string, input: ProfileUpdateInput): Promise<ProfileData> {
  const data: any = {};
  if (input.address !== undefined) data.address = input.address;
  if (input.lat !== undefined) data.lat = input.lat;
  if (input.lng !== undefined) data.lng = input.lng;
  if (input.diet !== undefined) data.diet = input.diet;
  if (input.allergens !== undefined) data.allergens = stringifyAllergens(input.allergens as Allergen[]);
  if (input.defaultBudget !== undefined) data.defaultBudget = input.defaultBudget;

  const profile = await prisma.profile.update({
    where: { userId },
    data,
  });

  return {
    ...profile,
    diet: parseDiet(profile.diet),
    allergens: parseAllergens(profile.allergens),
  };
}

// Re-export guardrail functions from db.ts
export { checkDietCompatibility, checkAllergenConflict, checkBudget, parseDiet, parseVegType } from '../common/db';