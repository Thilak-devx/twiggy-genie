/**
 * Database utilities for handling JSON fields and string enums
 * SQLite-compatible schema uses JSON strings for arrays and strings for enums
 */

// Allergen constants
export const ALLERGENS = [
  'DAIRY', 'EGG', 'GLUTEN', 'PEANUT', 'SHELLFISH', 'SOY', 'TREE_NUT'
] as const;

export type Allergen = typeof ALLERGENS[number];

export interface AllergenMetadata {
  known: boolean;
  allergens: Allergen[];
}

// Diet constants
export const DIETS = ['VEG', 'NONVEG', 'JAIN'] as const;
export type Diet = typeof DIETS[number];

// VegType constants (for dishes)
export const VEG_TYPES = ['VEG', 'NONVEG', 'EGG'] as const;
export type VegType = typeof VEG_TYPES[number];

// OrderStatus constants
export const ORDER_STATUSES = [
  'PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'
] as const;
export type OrderStatus = typeof ORDER_STATUSES[number];

// CartStatus constants
export const CART_STATUSES = ['ACTIVE', 'PREVIEWED', 'ORDERED', 'ABANDONED'] as const;
export type CartStatus = typeof CART_STATUSES[number];

// ConfirmationStatus constants
export const CONFIRMATION_STATUSES = ['PENDING', 'APPROVED', 'USED'] as const;
export type ConfirmationStatus = typeof CONFIRMATION_STATUSES[number];

/**
 * Parse allergens JSON string to array
 */
export function parseAllergenMetadata(value: unknown): AllergenMetadata {
  if (typeof value !== 'string' || !value.trim()) return { known: false, allergens: [] };
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return { known: false, allergens: [] };
    const normalized: Allergen[] = [];
    for (const item of parsed) {
      if (typeof item !== 'string') return { known: false, allergens: [] };
      const allergen = item.toUpperCase();
      if (!ALLERGENS.includes(allergen as Allergen)) return { known: false, allergens: [] };
      if (!normalized.includes(allergen as Allergen)) normalized.push(allergen as Allergen);
    }
    return { known: true, allergens: normalized };
  } catch {
    return { known: false, allergens: [] };
  }
}

export function parseAllergens(json: string | null | undefined): Allergen[] {
  return parseAllergenMetadata(json).allergens;
}

/**
 * Stringify allergens array to JSON
 */
export function stringifyAllergens(arr: Allergen[]): string {
  return JSON.stringify(arr);
}

/**
 * Validate and normalize diet string
 */
export function parseDiet(str: string | null | undefined): Diet {
  if (!str) return 'VEG';
  const upper = str.toUpperCase();
  return DIETS.includes(upper as Diet) ? upper as Diet : 'VEG';
}

export function parseDietStrict(value: unknown): Diet | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.toUpperCase();
  return DIETS.includes(normalized as Diet) ? normalized as Diet : undefined;
}

/**
 * Validate and normalize veg type string
 */
export function parseVegType(str: string | null | undefined): VegType {
  if (!str) return 'VEG';
  const upper = str.toUpperCase();
  return VEG_TYPES.includes(upper as VegType) ? upper as VegType : 'VEG';
}

export function parseVegTypeStrict(value: unknown): VegType | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.toUpperCase();
  return VEG_TYPES.includes(normalized as VegType) ? normalized as VegType : undefined;
}

/**
 * Validate order status
 */
export function parseOrderStatus(str: string | null | undefined): OrderStatus {
  if (!str) return 'PLACED';
  const upper = str.toUpperCase();
  return ORDER_STATUSES.includes(upper as OrderStatus) ? upper as OrderStatus : 'PLACED';
}

/**
 * Validate cart status
 */
export function parseCartStatus(str: string | null | undefined): CartStatus {
  if (!str) return 'ACTIVE';
  const upper = str.toUpperCase();
  return CART_STATUSES.includes(upper as CartStatus) ? upper as CartStatus : 'ACTIVE';
}

/**
 * Validate confirmation status
 */
export function parseConfirmationStatus(str: string | null | undefined): ConfirmationStatus {
  if (!str) return 'PENDING';
  const upper = str.toUpperCase();
  return CONFIRMATION_STATUSES.includes(upper as ConfirmationStatus) ? upper as ConfirmationStatus : 'PENDING';
}

/**
 * Check if user diet allows dish
 */
export function checkDietCompatibility(userDiet: Diet, dishVegType: VegType, dishJainFriendly: boolean): { allowed: boolean; reason?: string } {
  switch (userDiet) {
    case 'VEG':
      if (dishVegType !== 'VEG') {
        return { allowed: false, reason: 'Non-vegetarian or unverified dish is not allowed for vegetarian diet' };
      }
      return { allowed: true };

    case 'JAIN':
      if (dishVegType === 'NONVEG') {
        return { allowed: false, reason: 'Non-vegetarian dish not allowed for Jain diet' };
      }
      if (dishVegType !== 'VEG') {
        return { allowed: false, reason: 'Egg or unverified dish is not allowed for Jain diet' };
      }
      if (!dishJainFriendly) {
        return { allowed: false, reason: 'Dish not Jain-friendly' };
      }
      return { allowed: true };

    case 'NONVEG':
      return { allowed: true };

    default:
      return { allowed: false, reason: 'Unknown diet type' };
  }
}

/**
 * Check if dish contains user allergens
 */
export function checkAllergenConflict(userAllergens: Allergen[], dishAllergens: Allergen[]): { allowed: boolean; conflicts: Allergen[] } {
  const conflicts = userAllergens.filter(a => dishAllergens.includes(a));
  return {
    allowed: conflicts.length === 0,
    conflicts,
  };
}

/**
 * Check budget
 * Note: null or 0 budget means no limit
 */
export function checkBudget(userBudget: number | null, orderTotal: number): { allowed: boolean; budget: number | null; total: number } {
  if (userBudget === null || userBudget === 0) {
    return { allowed: true, budget: null, total: orderTotal };
  }
  return {
    allowed: orderTotal <= userBudget,
    budget: userBudget,
    total: orderTotal,
  };
}
