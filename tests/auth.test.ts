/**
 * Authentication Tests
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { register, login, verifyAccessToken, refreshAccessToken, getUserById, upsertProfile, getProfile } from '../src/auth/service';
import { testPrisma, createTestUserWithProfile, createTestUser, getValidAccessToken } from './setup';
import { Errors } from '../src/common/errors';

describe('Auth Service', () => {
  describe('register', () => {
    it('should register a new user', async () => {
      const result = await register({
        email: 'newuser@example.com',
        password: 'password123',
      });

      expect(result.user.email).toBe('newuser@example.com');
      expect(result.accessToken).toBeDefined();
      expect(result.refreshToken).toBeDefined();

      // Verify user in database
      const user = await testPrisma.user.findUnique({
        where: { email: 'newuser@example.com' },
      });
      expect(user).toBeDefined();
      expect(user!.email).toBe('newuser@example.com');
    });

    it('should register user with profile', async () => {
      const result = await register({
        email: 'userwithprofile@example.com',
        password: 'password123',
        address: '123 Main St',
        lat: 12.9716,
        lng: 77.5946,
        diet: 'VEG',
        allergens: ['PEANUT'],
        defaultBudget: 500,
      });

      expect(result.user.email).toBe('userwithprofile@example.com');

      const profile = await testPrisma.profile.findUnique({
        where: { userId: result.user.id },
      });
      expect(profile).toBeDefined();
      expect(profile!.address).toBe('123 Main St');
      expect(profile!.diet).toBe('VEG');
      expect(profile!.allergens).toContain('PEANUT');
      expect(profile!.defaultBudget).toBe(500);
    });

    it('should register user with city', async () => {
      const result = await register({
        email: 'userwithcity@example.com',
        password: 'password123',
        address: '123 Main St',
        city: 'Pune',
        lat: 18.5204,
        lng: 73.8567,
        diet: 'VEG',
        allergens: [],
        defaultBudget: 500,
      });

      expect(result.user.email).toBe('userwithcity@example.com');

      const profile = await testPrisma.profile.findUnique({
        where: { userId: result.user.id },
      });
      expect(profile).toBeDefined();
      expect(profile!.city).toBe('pune');
    });

    it('should register user without city (city defaults to empty)', async () => {
      const result = await register({
        email: 'nocity@example.com',
        password: 'password123',
        address: '123 Main St',
        lat: 12.9716,
        lng: 77.5946,
        diet: 'VEG',
        allergens: [],
        defaultBudget: 500,
      });

      expect(result.user.email).toBe('nocity@example.com');

      const profile = await testPrisma.profile.findUnique({
        where: { userId: result.user.id },
      });
      expect(profile).toBeDefined();
      expect(profile!.city).toBe('');
    });

    it('should reject registration with empty city string', async () => {
      await expect(register({
        email: 'invalidcity@example.com',
        password: 'password123',
        address: '123 Main St',
        city: '',
        lat: 12.9716,
        lng: 77.5946,
        diet: 'VEG',
        allergens: [],
        defaultBudget: 500,
      })).rejects.toThrow();
    });

    it('should trim and lowercase city on registration', async () => {
      const result = await register({
        email: 'citycase@example.com',
        password: 'password123',
        address: '123 Main St',
        city: '  PUNE  ',
        lat: 18.5204,
        lng: 73.8567,
        diet: 'VEG',
        allergens: [],
        defaultBudget: 500,
      });

      const profile = await testPrisma.profile.findUnique({
        where: { userId: result.user.id },
      });
      expect(profile!.city).toBe('pune');
    });

    it('should reject duplicate email', async () => {
      await register({
        email: 'duplicate@example.com',
        password: 'password123',
      });

      await expect(register({
        email: 'duplicate@example.com',
        password: 'differentpass',
      })).rejects.toThrow('Email already registered');
    });

    it('should reject weak password', async () => {
      await expect(register({
        email: 'weakpass@example.com',
        password: '123',
      })).rejects.toThrow();
    });

    it('should reject invalid email', async () => {
      await expect(register({
        email: 'not-an-email',
        password: 'password123',
      })).rejects.toThrow();
    });
  });

  describe('login', () => {
    beforeEach(async () => {
      await createTestUserWithProfile({
        email: 'logintest@example.com',
        password: 'correctpassword',
      });
    });

    it('should login with correct credentials', async () => {
      const result = await login({
        email: 'logintest@example.com',
        password: 'correctpassword',
      });

      expect(result.user.email).toBe('logintest@example.com');
      expect(result.accessToken).toBeDefined();
      expect(result.refreshToken).toBeDefined();
    });

    it('should reject wrong password', async () => {
      await expect(login({
        email: 'logintest@example.com',
        password: 'wrongpassword',
      })).rejects.toThrow('Invalid email or password');
    });

    it('should reject non-existent user', async () => {
      await expect(login({
        email: 'nonexistent@example.com',
        password: 'password123',
      })).rejects.toThrow('Invalid email or password');
    });
  });

  describe('verifyAccessToken', () => {
    it('should verify valid access token', async () => {
      const user = await createTestUserWithProfile({ email: 'tokenuser@example.com' });
      const token = await getValidAccessToken(user.id, user.email);

      const payload = await verifyAccessToken(token);
      expect(payload.userId).toBe(user.id);
      expect(payload.email).toBe(user.email);
      expect(payload.type).toBe('access');
    });

    it('should reject expired token', async () => {
      const { SignJWT } = await import('jose');
      const secret = new TextEncoder().encode('test-secret-key-for-testing-only-min-32-chars-long');
      const expiredToken = await new SignJWT({ userId: 'test', email: 'test@test.com', type: 'access' })
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuedAt()
        .setExpirationTime('0s') // Already expired
        .sign(secret);

      await expect(verifyAccessToken(expiredToken)).rejects.toThrow('Token verification failed');
    });

    it('should reject malformed token', async () => {
      await expect(verifyAccessToken('invalid.token.here')).rejects.toThrow();
    });

    it('should reject refresh token as access token', async () => {
      const { SignJWT } = await import('jose');
      const secret = new TextEncoder().encode('test-secret-key-for-testing-only-min-32-chars-long');
      const refreshToken = await new SignJWT({ userId: 'test', email: 'test@test.com', type: 'refresh' })
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuedAt()
        .setExpirationTime('1h')
        .sign(secret);

      await expect(verifyAccessToken(refreshToken)).rejects.toThrow('Invalid token type');
    });
  });

  describe('refreshAccessToken', () => {
    it('should generate new access token from valid refresh token', async () => {
      const user = await createTestUserWithProfile({ email: 'refreshtest@example.com' });
      const { SignJWT } = await import('jose');
      const secret = new TextEncoder().encode('test-secret-key-for-testing-only-min-32-chars-long');
      const refreshToken = await new SignJWT({ userId: user.id, email: user.email, type: 'refresh' })
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuedAt()
        .setExpirationTime('1h')
        .sign(secret);

      const newAccessToken = await refreshAccessToken(refreshToken);
      expect(newAccessToken).toBeDefined();
      expect(newAccessToken).not.toBe(refreshToken);

      // Verify new token works
      const payload = await verifyAccessToken(newAccessToken);
      expect(payload.userId).toBe(user.id);
    });

    it('should reject expired refresh token', async () => {
      const { SignJWT } = await import('jose');
      const secret = new TextEncoder().encode('test-secret-key-for-testing-only-min-32-chars-long');
      const expiredRefreshToken = await new SignJWT({ userId: 'test', email: 'test@test.com', type: 'refresh' })
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuedAt()
        .setExpirationTime('0s')
        .sign(secret);

      await expect(refreshAccessToken(expiredRefreshToken)).rejects.toThrow();
    });
  });

  describe('getUserById', () => {
    it('should return user by ID', async () => {
      const user = await createTestUserWithProfile({ email: 'getbyid@example.com' });
      const found = await getUserById(user.id);
      expect(found.id).toBe(user.id);
      expect(found.email).toBe(user.email);
    });

    it('should throw for non-existent user', async () => {
      await expect(getUserById('non-existent-id')).rejects.toThrow('User not found');
    });
  });

  describe('upsertProfile', () => {
    it('should create profile for user', async () => {
      const user = await createTestUserWithProfile({ email: 'profilecreate@example.com' });
      const profile = await upsertProfile(user.id, {
        address: '456 Profile Ave',
        lat: 13.0,
        lng: 77.6,
        diet: 'JAIN',
        allergens: ['DAIRY', 'EGG'],
        defaultBudget: 1000,
      });

      expect(profile.userId).toBe(user.id);
      expect(profile.diet).toBe('JAIN');
      expect(profile.allergens).toContain('DAIRY');
      expect(profile.defaultBudget).toBe(1000);
    });

    it('should update existing profile', async () => {
      const user = await createTestUserWithProfile({ email: 'profileupdate@example.com' });
      await upsertProfile(user.id, {
        address: 'Original Address',
        lat: 12.9,
        lng: 77.5,
        diet: 'VEG',
        allergens: [],
      });

      const updated = await upsertProfile(user.id, {
        address: 'Updated Address',
        lat: 13.0,
        lng: 77.6,
        diet: 'NONVEG',
        allergens: ['PEANUT'],
        defaultBudget: 2000,
      });

      expect(updated.address).toBe('Updated Address');
      expect(updated.diet).toBe('NONVEG');
      expect(updated.allergens).toContain('PEANUT');
      expect(updated.defaultBudget).toBe(2000);
    });

    it('should update city on existing profile', async () => {
      const user = await createTestUserWithProfile({ email: 'cityupdate@example.com' });

      const updated = await upsertProfile(user.id, {
        city: 'Pune',
      });

      expect(updated.city).toBe('pune');

      const profile = await testPrisma.profile.findUnique({
        where: { userId: user.id },
      });
      expect(profile!.city).toBe('pune');
    });
  });

  describe('getProfile', () => {
    it('should return profile for user', async () => {
      const user = await createTestUserWithProfile({ email: 'getprofile@example.com' });
      await upsertProfile(user.id, {
        address: 'Test Address',
        lat: 12.9,
        lng: 77.5,
        diet: 'VEG',
        allergens: ['SOY'],
      });

      const profile = await getProfile(user.id);
      expect(profile.userId).toBe(user.id);
      expect(profile.allergens).toContain('SOY');
    });

    it('should throw for user without profile', async () => {
      const user = await createTestUser({ email: 'noprofile@example.com' });
      // Don't create profile
      await expect(getProfile(user.id)).rejects.toThrow('Profile not found');
    });
  });
});