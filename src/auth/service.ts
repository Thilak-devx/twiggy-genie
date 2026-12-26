/**
 * Authentication Service
 * Handles user registration, login, JWT token management
 */

import bcrypt from 'bcryptjs';
import { SignJWT, jwtVerify, JWTPayload } from 'jose';
import prisma from '../common/prisma';
import { Errors, AppError } from '../common/errors';
import { RegisterInput, LoginInput, ProfileCreateInput, ProfileUpdateInput, RegisterSchema, LoginSchema, Allergen } from '../common/validation';
import { stringifyAllergens } from '../common/db';
import { validate } from '../common/validation';
import { getJwtSecretText } from '../common/config';

// JWT Configuration
const JWT_SECRET = new TextEncoder().encode(getJwtSecretText());
const ACCESS_TOKEN_EXPIRY = '1h';
const REFRESH_TOKEN_EXPIRY = '7d';

interface TokenPayload extends JWTPayload {
  userId: string;
  email: string;
  type: 'access' | 'refresh';
}

export interface AuthResult {
  user: {
    id: string;
    email: string;
  };
  accessToken: string;
  refreshToken: string;
}

export interface JWTVerifiedPayload {
  userId: string;
  email: string;
  type: 'access' | 'refresh';
}

/**
 * Generate access and refresh tokens
 */
async function generateTokens(userId: string, email: string): Promise<{ accessToken: string; refreshToken: string }> {
  const accessToken = await new SignJWT({ userId, email, type: 'access' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(ACCESS_TOKEN_EXPIRY)
    .sign(JWT_SECRET);

  const refreshToken = await new SignJWT({ userId, email, type: 'refresh' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(REFRESH_TOKEN_EXPIRY)
    .sign(JWT_SECRET);

  return { accessToken, refreshToken };
}

/**
 * Register a new user with optional profile
 */
export async function register(input: RegisterInput): Promise<AuthResult> {
  // Validate input
  const validatedInput = validate(RegisterSchema, input);
  
  // Check if user exists
  const existingUser = await prisma.user.findUnique({
    where: { email: validatedInput.email.toLowerCase() },
  });

  if (existingUser) {
    throw Errors.validationError('Email already registered', { email: validatedInput.email });
  }

  // Hash password
  const passwordHash = await bcrypt.hash(validatedInput.password, 12);

  // Create user and profile in transaction
  const result = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email: validatedInput.email.toLowerCase(),
        passwordHash,
      },
    });

    // Create profile if address provided
    if (validatedInput.address) {
      await tx.profile.create({
        data: {
          userId: user.id,
          address: validatedInput.address,
          city: validatedInput.city?.trim().toLowerCase() ?? '',
          lat: validatedInput.lat ?? 0,
          lng: validatedInput.lng ?? 0,
          diet: validatedInput.diet ?? 'VEG',
          allergens: stringifyAllergens((validatedInput.allergens as Allergen[]) ?? []),
          defaultBudget: validatedInput.defaultBudget ?? null,
        },
      });
    }

    return user;
  });

  const tokens = await generateTokens(result.id, result.email);
  return {
    user: { id: result.id, email: result.email },
    ...tokens,
  };
}

/**
 * Login user and return tokens
 */
export async function login(input: LoginInput): Promise<AuthResult> {
  const validatedInput = validate(LoginSchema, input);
  
  const user = await prisma.user.findUnique({
    where: { email: validatedInput.email.toLowerCase() },
  });

  if (!user) {
    throw Errors.invalidInput('Invalid email or password');
  }

  const validPassword = await bcrypt.compare(validatedInput.password, user.passwordHash);
  if (!validPassword) {
    throw Errors.invalidInput('Invalid email or password');
  }

  const tokens = await generateTokens(user.id, user.email);
  return {
    user: { id: user.id, email: user.email },
    ...tokens,
  };
}

/**
 * Verify access token and return payload
 */
export async function verifyAccessToken(token: string): Promise<JWTVerifiedPayload> {
  try {
    const { payload } = await jwtVerify(token, JWT_SECRET);
    const typedPayload = payload as unknown as TokenPayload;

    if (typedPayload.type !== 'access') {
      throw Errors.invalidToken('Invalid token type');
    }

    return {
      userId: typedPayload.userId,
      email: typedPayload.email,
      type: 'access',
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw Errors.invalidToken('Token verification failed');
  }
}

/**
 * Verify refresh token and return new access token
 */
export async function refreshAccessToken(refreshToken: string): Promise<string> {
  try {
    const { payload } = await jwtVerify(refreshToken, JWT_SECRET);
    const typedPayload = payload as unknown as TokenPayload;

    if (typedPayload.type !== 'refresh') {
      throw Errors.invalidToken('Invalid token type');
    }

    const newAccessToken = await new SignJWT({ userId: typedPayload.userId, email: typedPayload.email, type: 'access' })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime(ACCESS_TOKEN_EXPIRY)
      .sign(JWT_SECRET);

    return newAccessToken;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw Errors.invalidToken('Refresh token verification failed');
  }
}

/**
 * Get user by ID (for auth middleware)
 */
export async function getUserById(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, createdAt: true },
  });

  if (!user) {
    throw Errors.userNotFound(userId);
  }

  return user;
}

/**
 * Create or update profile for user
 */
export async function upsertProfile(userId: string, input: ProfileUpdateInput) {
  const existing = await prisma.profile.findUnique({ where: { userId }, select: { id: true } });
  const updateData: import('@prisma/client').Prisma.ProfileUpdateInput = {};
  if (input.address !== undefined) updateData.address = input.address;
  if (input.city !== undefined) updateData.city = input.city.trim().toLowerCase();
  if (input.lat !== undefined) updateData.lat = input.lat;
  if (input.lng !== undefined) updateData.lng = input.lng;
  if (input.diet !== undefined) updateData.diet = input.diet;
  if (input.allergens !== undefined) updateData.allergens = stringifyAllergens(input.allergens as Allergen[]);
  if (input.defaultBudget !== undefined) updateData.defaultBudget = input.defaultBudget;

  if (existing) {
    return prisma.profile.update({ where: { userId }, data: updateData });
  }

  if (input.address === undefined || input.lat === undefined || input.lng === undefined) {
    throw Errors.validationError('Address and coordinates are required to create a profile');
  }
  return prisma.profile.create({
    data: {
      userId,
      address: input.address,
      city: input.city?.trim().toLowerCase() ?? '',
      lat: input.lat,
      lng: input.lng,
      diet: input.diet ?? 'VEG',
      allergens: stringifyAllergens((input.allergens as Allergen[]) ?? []),
      defaultBudget: input.defaultBudget ?? null,
    },
  });
}

/**
 * Get profile by user ID
 */
export async function getProfile(userId: string) {
  const profile = await prisma.profile.findUnique({
    where: { userId },
  });

  if (!profile) {
    throw Errors.profileNotFound(userId);
  }

  return profile;
}
