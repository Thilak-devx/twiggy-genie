/**
 * Standardized error codes and classes for the application
 * Used across HTTP API and MCP tools
 */

export const ErrorCodes = {
  // Authentication & Authorization
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  INVALID_TOKEN: 'INVALID_TOKEN',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',

  // Validation
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  INVALID_INPUT: 'INVALID_INPUT',

  // Resource Not Found
  NOT_FOUND: 'NOT_FOUND',
  USER_NOT_FOUND: 'USER_NOT_FOUND',
  RESTAURANT_NOT_FOUND: 'RESTAURANT_NOT_FOUND',
  DISH_NOT_FOUND: 'DISH_NOT_FOUND',
  CART_NOT_FOUND: 'CART_NOT_FOUND',
  ORDER_NOT_FOUND: 'ORDER_NOT_FOUND',
  CONFIRMATION_NOT_FOUND: 'CONFIRMATION_NOT_FOUND',
  PROFILE_NOT_FOUND: 'PROFILE_NOT_FOUND',

  // Business Logic - Guardrails
  ALLERGEN_CONFLICT: 'ALLERGEN_CONFLICT',
  DIET_CONFLICT: 'DIET_CONFLICT',
  GUARDRAIL_METADATA_UNAVAILABLE: 'GUARDRAIL_METADATA_UNAVAILABLE',
  BUDGET_EXCEEDED: 'BUDGET_EXCEEDED',
  RESTAURANT_CLOSED: 'RESTAURANT_CLOSED',
  INVALID_CONFIRMATION: 'INVALID_CONFIRMATION',
  CONFIRMATION_EXPIRED: 'CONFIRMATION_EXPIRED',
  RECONFIRMATION_REQUIRED: 'RECONFIRMATION_REQUIRED',
  INVALID_STATE: 'INVALID_STATE',
  CART_EMPTY: 'CART_EMPTY',
  WRONG_RESTAURANT: 'WRONG_RESTAURANT',

  // Internal
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;

export type ErrorCode = typeof ErrorCodes[keyof typeof ErrorCodes];

export interface AppErrorDetails {
  [key: string]: unknown;
}

export class AppError extends Error {
  public readonly code: ErrorCode;
  public readonly statusCode: number;
  public readonly details?: AppErrorDetails;

  constructor(code: ErrorCode, message: string, details?: AppErrorDetails, statusCode = 400) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
    Error.captureStackTrace(this, this.constructor);
  }

  toJSON() {
    return {
      code: this.code,
      message: this.message,
      details: this.details,
    };
  }
}

// Pre-defined error creators
export const Errors = {
  unauthorized: (message = 'Authentication required', details?: AppErrorDetails) =>
    new AppError(ErrorCodes.UNAUTHORIZED, message, details, 401),

  forbidden: (message = 'Access denied', details?: AppErrorDetails) =>
    new AppError(ErrorCodes.FORBIDDEN, message, details, 403),

  invalidToken: (message = 'Invalid or malformed token', details?: AppErrorDetails) =>
    new AppError(ErrorCodes.INVALID_TOKEN, message, details, 401),

  tokenExpired: (message = 'Token has expired', details?: AppErrorDetails) =>
    new AppError(ErrorCodes.TOKEN_EXPIRED, message, details, 401),

  validationError: (message: string, details?: AppErrorDetails) =>
    new AppError(ErrorCodes.VALIDATION_ERROR, message, details, 400),

  invalidInput: (message: string, details?: AppErrorDetails) =>
    new AppError(ErrorCodes.INVALID_INPUT, message, details, 400),

  notFound: (resource: string, id?: string) =>
    new AppError(
      ErrorCodes.NOT_FOUND,
      `${resource}${id ? ` (${id})` : ''} not found`,
      { resource, id },
      404
    ),

  userNotFound: (id: string) =>
    new AppError(ErrorCodes.USER_NOT_FOUND, `User not found`, { userId: id }, 404),

  restaurantNotFound: (id: string) =>
    new AppError(ErrorCodes.RESTAURANT_NOT_FOUND, `Restaurant not found`, { restaurantId: id }, 404),

  dishNotFound: (id: string) =>
    new AppError(ErrorCodes.DISH_NOT_FOUND, `Dish not found`, { dishId: id }, 404),

  cartNotFound: (id: string) =>
    new AppError(ErrorCodes.CART_NOT_FOUND, `Cart not found`, { cartId: id }, 404),

  orderNotFound: (id: string) =>
    new AppError(ErrorCodes.ORDER_NOT_FOUND, `Order not found`, { orderId: id }, 404),

  confirmationNotFound: (id: string) =>
    new AppError(ErrorCodes.CONFIRMATION_NOT_FOUND, `Confirmation not found`, { confirmationId: id }, 404),

  profileNotFound: (id: string) =>
    new AppError(ErrorCodes.PROFILE_NOT_FOUND, `Profile not found`, { userId: id }, 404),

  allergenConflict: (allergen: string, dishId: string, dishName: string) =>
    new AppError(
      ErrorCodes.ALLERGEN_CONFLICT,
      `Dish contains allergen: ${allergen}`,
      { allergen, dishId, dishName },
      409
    ),

  dietConflict: (diet: string, dishId: string, dishName: string, dishVegType: string) =>
    new AppError(
      ErrorCodes.DIET_CONFLICT,
      `Dish incompatible with diet: ${diet}`,
      { diet, dishId, dishName, dishVegType },
      409
    ),

  guardrailMetadataUnavailable: () =>
    new AppError(
      ErrorCodes.GUARDRAIL_METADATA_UNAVAILABLE,
      'Dietary or allergen safety metadata is unavailable. Choose another dish or correct the profile.',
      undefined,
      409
    ),

  budgetExceeded: (budget: number, total: number) =>
    new AppError(
      ErrorCodes.BUDGET_EXCEEDED,
      `Order total ₹${total} exceeds budget ₹${budget}`,
      { budget, total },
      409
    ),

  restaurantClosed: (restaurantId: string, restaurantName: string) =>
    new AppError(
      ErrorCodes.RESTAURANT_CLOSED,
      `Restaurant is closed`,
      { restaurantId, restaurantName },
      409
    ),

  invalidConfirmation: (message = 'Invalid confirmation') =>
    new AppError(ErrorCodes.INVALID_CONFIRMATION, message, undefined, 409),

  confirmationExpired: (confirmationId: string) =>
    new AppError(
      ErrorCodes.CONFIRMATION_EXPIRED,
      'Confirmation has expired',
      { confirmationId },
      409
    ),

  reconfirmationRequired: (confirmationId: string, total: number) =>
    new AppError(
      ErrorCodes.RECONFIRMATION_REQUIRED,
      `Order total ₹${total} exceeds ₹2,000 - reconfirmation required`,
      { confirmationId, total },
      409
    ),

  invalidState: (message: string, details?: AppErrorDetails) =>
    new AppError(ErrorCodes.INVALID_STATE, message, details, 409),

  cartEmpty: () =>
    new AppError(ErrorCodes.CART_EMPTY, 'Cart is empty', undefined, 409),

  wrongRestaurant: (cartRestaurantId: string, dishRestaurantId: string) =>
    new AppError(
      ErrorCodes.WRONG_RESTAURANT,
      'Cannot add dishes from different restaurants to the same cart',
      { cartRestaurantId, dishRestaurantId },
      409
    ),

  crossCityOrder: (userCity: string, restaurantCity: string) =>
    new AppError(
      ErrorCodes.VALIDATION_ERROR,
      `Cannot order from a restaurant in ${restaurantCity}. Your delivery address is in ${userCity}.`,
      { userCity, restaurantCity },
      409
    ),

  internalError: (message = 'Internal server error', details?: AppErrorDetails) =>
    new AppError(ErrorCodes.INTERNAL_ERROR, message, details, 500),
};

// Type guard for AppError
export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}
