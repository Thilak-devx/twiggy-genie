/**
 * Test Setup
 * Configures test database and utilities
 */

import { PrismaClient } from '@prisma/client';
import { beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import * as path from 'path';
import * as fs from 'fs';
import { setPrismaClient, resetPrismaClient } from '../src/common/prisma';
import { execSync } from 'child_process';

// Test database - SQLite file-based for tests
const TEST_DATABASE_URL = `file:${path.join(__dirname, '..', 'test.db')}?schema=public`;

console.log('[Test Setup] TEST_DATABASE_URL:', TEST_DATABASE_URL);
console.log('[Test Setup] Resolved path:', path.join(__dirname, '..', 'test.db'));

// Create test Prisma client
export const testPrisma = new PrismaClient({
  datasources: {
    db: { url: TEST_DATABASE_URL },
  },
  log: ['error', 'warn'],
});

// Inject test Prisma client into services
setPrismaClient(testPrisma);

// Mock environment variables for tests
vi.stubEnv('DATABASE_URL', TEST_DATABASE_URL);
vi.stubEnv('TEST_DATABASE_URL', TEST_DATABASE_URL);
vi.stubEnv('JWT_SECRET', 'test-secret-key-for-testing-only-min-32-chars-long');
vi.stubEnv('NODE_ENV', 'test');
vi.stubEnv('CONFIRMATION_EXPIRY_MINUTES', '10');
vi.stubEnv('TRAVEL_SPEED_KMH', '25');
vi.stubEnv('HIGH_TOTAL_THRESHOLD', '2000');

// Helper functions for JSON fields
function parseAllergens(json: string): string[] {
  try { return JSON.parse(json); } catch { return []; }
}

function stringifyAllergens(arr: string[]): string {
  return JSON.stringify(arr);
}

// Attach helpers to testPrisma for easy access
(testPrisma as any).parseAllergens = parseAllergens;
(testPrisma as any).stringifyAllergens = stringifyAllergens;

beforeAll(async () => {
  console.log('[Test Setup] Connecting to test database...');
  await testPrisma.$connect();
  console.log('[Test Setup] Connected to test database');
  
  // Check if tables exist, if not push schema
  const tables = await testPrisma.$queryRaw`SELECT name FROM sqlite_master WHERE type='table'`;
  console.log('[Test Setup] Tables in test database:', tables);
  
  if ((tables as any[]).length === 0) {
    console.log('[Test Setup] No tables found, pushing schema...');
    execSync('npx prisma db push', { 
      cwd: path.join(__dirname, '..'),
      env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
      stdio: 'inherit'
    });
    console.log('[Test Setup] Schema pushed successfully');
  }
  
  await testPrisma.$executeRaw`PRAGMA foreign_keys = ON`;
  
  const tablesAfter = await testPrisma.$queryRaw`SELECT name FROM sqlite_master WHERE type='table'`;
  console.log('[Test Setup] Tables after setup:', tablesAfter);
});

afterAll(async () => {
  console.log('[Test Setup] Disconnecting from test database...');
  await testPrisma.$disconnect();
  resetPrismaClient();
  
  // Keep test database for inspection (comment out to auto-clean)
  // const testDbPath = path.join(__dirname, '..', 'test.db');
  // if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
  // const testDbWalPath = testDbPath + '-wal';
  // if (fs.existsSync(testDbWalPath)) fs.unlinkSync(testDbWalPath);
  // const testDbShmPath = testDbPath + '-shm';
  // if (fs.existsSync(testDbShmPath)) fs.unlinkSync(testDbShmPath);
});

async function cleanupDatabase() {
  console.log('[Test Setup] Cleaning up database...');
  // Delete in correct FK order - everything, so all tests start fresh
  await testPrisma.cartItem.deleteMany();
  await testPrisma.confirmation.deleteMany();
  await testPrisma.order.deleteMany();
  await testPrisma.cart.deleteMany();
  await testPrisma.dish.deleteMany();
  await testPrisma.restaurant.deleteMany();
  await testPrisma.profile.deleteMany();
  await testPrisma.user.deleteMany();
  console.log('[Test Setup] Cleanup complete');
}

beforeEach(async () => {
  await cleanupDatabase();
});

afterEach(async () => {
  await cleanupDatabase();
});

// Test utilities
import bcrypt from 'bcryptjs';

let userIdCounter = 0;

/**
 * Create a test user with profile in one call
 * This avoids issues with separate user/profile creation
 */
export async function createTestUserWithProfile(overrides: Partial<{
  email: string;
  password: string;
  address: string;
  lat: number;
  lng: number;
  diet: 'VEG' | 'NONVEG' | 'JAIN';
  allergens: string[];
  defaultBudget: number | null;
}> = {}) {
  const passwordHash = await bcrypt.hash(overrides.password || 'testpass123', 12);

  const email = overrides.email || `test-${Date.now()}-${++userIdCounter}-${Math.random().toString(36).substr(2, 9)}@example.com`;
  
  const user = await testPrisma.user.create({
    data: {
      email,
      passwordHash,
      profile: {
        create: {
          address: overrides.address || '123 Test St',
          lat: overrides.lat ?? 12.9716,
          lng: overrides.lng ?? 77.5946,
          diet: overrides.diet ?? 'VEG',
          allergens: JSON.stringify(overrides.allergens ?? []),
          defaultBudget: overrides.defaultBudget ?? null,
        },
      },
    },
    include: { profile: true },
  });

  return user;
}

/**
 * Create a test user (without profile)
 */
export async function createTestUser(overrides: Partial<{
  email: string;
  password: string;
}> = {}) {
  const passwordHash = await bcrypt.hash(overrides.password || 'testpass123', 12);

  const email = overrides.email || `test-${Date.now()}-${++userIdCounter}-${Math.random().toString(36).substr(2, 9)}@example.com`;
  
  const user = await testPrisma.user.create({
    data: {
      email,
      passwordHash: passwordHash,
    },
  });

  return user;
}

/**
 * Create or update profile for existing user
 */
export async function createTestProfile(userId: string, overrides: Partial<{
  address: string;
  lat: number;
  lng: number;
  diet: 'VEG' | 'NONVEG' | 'JAIN';
  allergens: string[];
  defaultBudget: number | null;
}> = {}) {
  // First verify user exists
  const user = await testPrisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw new Error(`User ${userId} not found - cannot create profile`);
  }
  
  // Use upsert to handle case where profile might already exist
  return testPrisma.profile.upsert({
    where: { userId },
    create: {
      userId,
      address: overrides.address || '123 Test St',
      lat: overrides.lat ?? 12.9716,
      lng: overrides.lng ?? 77.5946,
      diet: overrides.diet ?? 'VEG',
      allergens: JSON.stringify(overrides.allergens ?? []),
      defaultBudget: overrides.defaultBudget ?? null,
    },
    update: {
      address: overrides.address,
      lat: overrides.lat,
      lng: overrides.lng,
      diet: overrides.diet,
      allergens: overrides.allergens !== undefined ? JSON.stringify(overrides.allergens) : undefined,
      defaultBudget: overrides.defaultBudget,
    },
  });
}

export async function getValidAccessToken(userId: string, email: string): Promise<string> {
  // Dynamic import to avoid issues with vitest
  const { SignJWT } = await import('jose');
  const secret = new TextEncoder().encode('test-secret-key-for-testing-only-min-32-chars-long');
  return new SignJWT({ userId, email, type: 'access' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(secret);
}

// Helper to generate unique test IDs
export function uniqueId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
}