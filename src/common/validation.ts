/**
 * Zod validation schemas for all API inputs
 * Runtime validation matching TypeScript types
 */

import { z } from 'zod';
import { Errors } from './errors';

// ============================================
// ENUM SCHEMAS (matching Prisma enums)
// ============================================

export const DietSchema = z.enum(['VEG', 'NONVEG', 'JAIN']);
export type Diet = z.infer<typeof DietSchema>;

export const AllergenSchema = z.enum([
  'DAIRY', 'EGG', 'GLUTEN', 'PEANUT', 'SHELLFISH', 'SOY', 'TREE_NUT'
]);
export type Allergen = z.infer<typeof AllergenSchema>;

export const OrderStatusSchema = z.enum([
  'PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'
]);
export type OrderStatus = z.infer<typeof OrderStatusSchema>;

export const CartStatusSchema = z.enum(['ACTIVE', 'PREVIEWED', 'ORDERED', 'ABANDONED']);
export type CartStatus = z.infer<typeof CartStatusSchema>;

export const ConfirmationStatusSchema = z.enum(['PENDING', 'APPROVED', 'USED']);
export type ConfirmationStatus = z.infer<typeof ConfirmationStatusSchema>;

// ============================================
// AUTH SCHEMAS
// ============================================

export const RegisterSchema = z.object({
  email: z.string().email('Invalid email format'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  // Profile fields (optional at registration, required for ordering)
  address: z.string().min(5, 'Address too short').optional(),
  city: z.string().min(1, 'City is required').optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  diet: DietSchema.optional(),
  allergens: z.array(AllergenSchema).default([]).optional(),
  defaultBudget: z.number().int().positive().max(100000).optional(),
}).strict();

export const LoginSchema = z.object({
  email: z.string().email('Invalid email format'),
  password: z.string().min(1, 'Password required'),
}).strict();

export const AuthTokensSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string().optional(),
});

export type RegisterInput = z.infer<typeof RegisterSchema>;
export type LoginInput = z.infer<typeof LoginSchema>;

// ============================================
// PROFILE SCHEMAS
// ============================================

export const ProfileCreateSchema = z.object({
  address: z.string().min(5, 'Address too short'),
  city: z.string().min(1, 'City is required'),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  diet: DietSchema.default('VEG'),
  allergens: z.array(AllergenSchema).default([]),
  defaultBudget: z.number().int().positive().max(100000).optional(),
}).strict();

export const ProfileUpdateSchema = ProfileCreateSchema.partial().strict();

export type ProfileCreateInput = z.infer<typeof ProfileCreateSchema>;
export type ProfileUpdateInput = z.infer<typeof ProfileUpdateSchema>;

// ============================================
// RESTAURANT SEARCH SCHEMAS
// ============================================

export const RestaurantSearchSchema = z.object({
  city: z.string().optional(),
  cuisine: z.string().optional(),
  priceBand: z.number().int().min(1).max(3).optional(),
  isOpen: z.boolean().optional().default(true),
  limit: z.number().int().positive().max(100).default(20).optional(),
  offset: z.number().int().nonnegative().default(0).optional(),
}).strict();

export type RestaurantSearchInput = z.infer<typeof RestaurantSearchSchema>;

// ============================================
// CART SCHEMAS
// ============================================

export const AddToCartSchema = z.object({
  dishId: z.string().regex(/^D\d{4}$/, 'Invalid dish ID format'),
  quantity: z.number().int().positive().max(100).default(1),
}).strict();

export const UpdateCartItemSchema = z.object({
  dishId: z.string().regex(/^D\d{4}$/, 'Invalid dish ID format'),
  quantity: z.number().int().nonnegative().max(100), // 0 = remove
}).strict();

export type AddToCartInput = z.infer<typeof AddToCartSchema>;
export type AddToCartOutput = z.output<typeof AddToCartSchema>;
export type UpdateCartItemInput = z.infer<typeof UpdateCartItemSchema>;
export type UpdateCartItemOutput = z.output<typeof UpdateCartItemSchema>;

// ============================================
// ORDER SCHEMAS
// ============================================

export const PreviewOrderSchema = z.object({
  // Optional budget override for this specific order
  budget: z.number().int().positive().max(100000).optional(),
}).strict();

export const PlaceOrderSchema = z.object({
  confirmationId: z.string().uuid('Invalid confirmation ID format'),
}).strict();

export const ApproveConfirmationSchema = z.object({
  stage: z.enum(['INITIAL', 'HIGH_VALUE']),
}).strict();

export type PreviewOrderInput = z.infer<typeof PreviewOrderSchema>;
export type PlaceOrderInput = z.infer<typeof PlaceOrderSchema>;
export type ApproveConfirmationInput = z.infer<typeof ApproveConfirmationSchema>;

// ============================================
// MCP TOOL SCHEMAS (matching architecture.md exactly)
// ============================================

export const McpSearchRestaurantsSchema = z.object({
  city: z.string().optional(),
  cuisine: z.string().optional(),
  price_band: z.number().int().min(1).max(3).optional(),
  is_open: z.boolean().optional(),
}).strict();

export const McpGetMenuSchema = z.object({
  restaurant_id: z.string().regex(/^R\d{3}$/, 'Invalid restaurant ID format'),
}).strict();

export const McpAddToCartSchema = z.object({
  dish_id: z.string().regex(/^D\d{4}$/, 'Invalid dish ID format'),
  quantity: z.number().int().positive().max(100).default(1),
}).strict();

export const McpViewCartSchema = z.object({}).strict();

export const McpPreviewOrderSchema = z.object({}).strict();

export const McpPlaceOrderSchema = z.object({
  confirmation_id: z.string().uuid('Invalid confirmation ID format'),
}).strict();

export const McpTrackOrderSchema = z.object({
  order_id: z.string().uuid('Invalid order ID format'),
}).strict();

export const McpCancelOrderSchema = z.object({
  order_id: z.string().uuid('Invalid order ID format'),
}).strict();

export type McpSearchRestaurantsInput = z.infer<typeof McpSearchRestaurantsSchema>;
export type McpGetMenuInput = z.infer<typeof McpGetMenuSchema>;
export type McpAddToCartInput = z.infer<typeof McpAddToCartSchema>;
export type McpViewCartInput = z.infer<typeof McpViewCartSchema>;
export type McpPreviewOrderInput = z.infer<typeof McpPreviewOrderSchema>;
export type McpPlaceOrderInput = z.infer<typeof McpPlaceOrderSchema>;
export type McpTrackOrderInput = z.infer<typeof McpTrackOrderSchema>;
export type McpCancelOrderInput = z.infer<typeof McpCancelOrderSchema>;

// ============================================
// RESPONSE SCHEMAS
// ============================================

export const RestaurantSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  price_band: z.number(),
  rating: z.number(),
  display_description: z.string(),
});

export const DishSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  veg_type: z.string(),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(AllergenSchema),
  price: z.number(),
  prep_minutes: z.number(),
  rating: z.number(),
});

export const CartItemSchema = z.object({
  dish_id: z.string(),
  dish_name: z.string(),
  quantity: z.number(),
  price: z.number(),
  line_total: z.number(),
});

export const CartSchema = z.object({
  cart_id: z.string(),
  restaurant_id: z.string().nullable(),
  items: z.array(CartItemSchema),
  total: z.number(),
});

export const ConfirmationSchema = z.object({
  confirmation_id: z.string(),
  total: z.number(),
  eta_minutes: z.number(),
  requires_reconfirmation: z.boolean(),
  expires_at: z.string().datetime(),
});

export const OrderSchema = z.object({
  order_id: z.string(),
  status: OrderStatusSchema,
  total: z.number(),
  eta_minutes: z.number(),
  items: z.array(CartItemSchema),
});

// ============================================
// VALIDATION HELPER
// ============================================

export function validate<T extends z.ZodTypeAny>(schema: T, data: unknown): z.output<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    const errors = result.error.errors.map(e => `${e.path.join('.')}: ${e.message}`).join('; ');
    throw Errors.validationError(`Invalid input: ${errors}`);
  }
  return result.data;
}
