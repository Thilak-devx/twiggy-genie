/**
 * Authentication Routes
 * POST /auth/register - Register new user
 * POST /auth/login - Login user
 * POST /auth/refresh - Refresh access token
 * GET /auth/me - Get current user info
 */

import { FastifyInstance } from 'fastify';
import { register, login, verifyAccessToken, refreshAccessToken, getUserById, upsertProfile, getProfile } from './service';
import { RegisterSchema, LoginSchema, ProfileCreateSchema, ProfileUpdateSchema } from '../common/validation';
import { Errors } from '../common/errors';
import { validate } from '../common/validation';
import { getCorsOrigin, getRefreshCookieOptions } from '../common/config';

function rejectUnexpectedCookieOrigin(request: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply): boolean {
  const origin = request.headers.origin;
  if (!origin || origin === getCorsOrigin()) return false;
  reply.code(403).send({ code: 'FORBIDDEN', message: 'Origin not allowed' });
  return true;
}

export async function authRoutes(app: FastifyInstance) {
  // Register
  app.post('/auth/register', async (request, reply) => {
    if (rejectUnexpectedCookieOrigin(request, reply)) return;
    const input = validate(RegisterSchema, request.body);
    const result = await register(input);

    // Set refresh token as httpOnly cookie
    reply.setCookie('refreshToken', result.refreshToken, getRefreshCookieOptions());

    return reply.code(201).send({
      user: result.user,
      accessToken: result.accessToken,
    });
  });

  // Login
  app.post('/auth/login', async (request, reply) => {
    if (rejectUnexpectedCookieOrigin(request, reply)) return;
    const input = validate(LoginSchema, request.body);
    const result = await login(input);

    reply.setCookie('refreshToken', result.refreshToken, getRefreshCookieOptions());

    return reply.send({
      user: result.user,
      accessToken: result.accessToken,
    });
  });

  // Refresh access token
  app.post('/auth/refresh', async (request, reply) => {
    if (rejectUnexpectedCookieOrigin(request, reply)) return;
    const refreshToken = request.cookies.refreshToken;

    if (!refreshToken) {
      throw Errors.unauthorized('Refresh token not provided');
    }

    const accessToken = await refreshAccessToken(refreshToken);

    return reply.send({ accessToken });
  });

  // Get current user (requires auth)
  app.get('/auth/me', async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      throw Errors.unauthorized('Authorization header required');
    }

    const token = authHeader.slice(7);
    const payload = await verifyAccessToken(token);
    const user = await getUserById(payload.userId);

    return reply.send({ user });
  });

  // Create/Update profile (requires auth)
  app.post('/auth/profile', async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      throw Errors.unauthorized('Authorization header required');
    }

    const token = authHeader.slice(7);
    const payload = await verifyAccessToken(token);
    const input = validate(ProfileCreateSchema, request.body);

    const profile = await upsertProfile(payload.userId, input);

    return reply.code(201).send({ profile });
  });

  app.patch('/auth/profile', async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      throw Errors.unauthorized('Authorization header required');
    }

    const token = authHeader.slice(7);
    const payload = await verifyAccessToken(token);
    const input = validate(ProfileUpdateSchema, request.body);

    const profile = await upsertProfile(payload.userId, input);

    return reply.send({ profile });
  });

  // Get profile (requires auth)
  app.get('/auth/profile', async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      throw Errors.unauthorized('Authorization header required');
    }

    const token = authHeader.slice(7);
    const payload = await verifyAccessToken(token);
    const profile = await getProfile(payload.userId);

    return reply.send({ profile });
  });

  // Logout (clear cookie)
  app.post('/auth/logout', async (request, reply) => {
    if (rejectUnexpectedCookieOrigin(request, reply)) return;
    const { path, secure, sameSite } = getRefreshCookieOptions();
    reply.clearCookie('refreshToken', { path, secure, sameSite });
    return reply.send({ success: true });
  });
}
