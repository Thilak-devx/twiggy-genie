import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { authRoutes } from '../src/auth/routes';
import { getJwtSecretText } from '../src/common/config';
import { setPrismaClient } from '../src/common/prisma';
import { testPrisma } from './setup';

const productionOrigin = 'https://frontend.demo.example';

async function makeAuthApp(): Promise<FastifyInstance> {
  const app = Fastify();
  await app.register(cookie, { secret: getJwtSecretText() });
  await app.register(cors, { origin: process.env.CORS_ORIGIN || 'http://localhost:5173', credentials: true });
  await app.register(authRoutes, { prefix: '/api' });
  return app;
}

function cookieHeader(response: { headers: Record<string, unknown> }): string {
  const value = response.headers['set-cookie'];
  return Array.isArray(value) ? String(value[0]) : String(value ?? '');
}

describe('separate-origin CORS and refresh cookies', () => {
  const apps: FastifyInstance[] = [];

  afterEach(async () => {
    for (const app of apps.splice(0)) await app.close();
    setPrismaClient(testPrisma);
    vi.unstubAllEnvs();
  });

  it('uses the exact configured production origin and credentials CORS header', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('COOKIE_SAME_SITE', 'none');
    vi.stubEnv('JWT_SECRET', 'test-only-production-cookie-signing-secret-32-characters');
    vi.stubEnv('CORS_ORIGIN', productionOrigin);
    const app = await makeAuthApp();
    apps.push(app);

    const allowed = await app.inject({
      method: 'OPTIONS',
      url: '/api/auth/login',
      headers: {
        origin: productionOrigin,
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    });
    expect(allowed.headers['access-control-allow-origin']).toBe(productionOrigin);
    expect(allowed.headers['access-control-allow-credentials']).toBe('true');

    const denied = await app.inject({
      method: 'OPTIONS',
      url: '/api/auth/login',
      headers: {
        origin: 'https://other.example.test',
        'access-control-request-method': 'POST',
      },
    });
    expect(denied.headers['access-control-allow-origin']).toBe(productionOrigin);
    expect(denied.headers['access-control-allow-origin']).not.toBe('https://other.example.test');
  });

  it('sets Secure SameSite=None refresh cookies on registration, login, and refresh in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('COOKIE_SAME_SITE', 'none');
    vi.stubEnv('JWT_SECRET', 'test-only-production-cookie-signing-secret-32-characters');
    vi.stubEnv('CORS_ORIGIN', productionOrigin);
    const app = await makeAuthApp();
    apps.push(app);

    const email = `cross-origin-${Date.now()}@example.test`;
    const registration = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      headers: { origin: productionOrigin },
      payload: { email, password: 'password123' },
    });
    expect(registration.statusCode).toBe(201);
    const registrationCookie = cookieHeader(registration);
    expect(registrationCookie).toMatch(/HttpOnly/i);
    expect(registrationCookie).toMatch(/Secure/i);
    expect(registrationCookie).toMatch(/SameSite=None/i);
    expect(registration.headers['access-control-allow-origin']).toBe(productionOrigin);
    expect(registration.headers['access-control-allow-credentials']).toBe('true');

    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin: productionOrigin },
      payload: { email, password: 'password123' },
    });
    expect(login.statusCode).toBe(200);
    expect(cookieHeader(login)).toMatch(/Secure/i);
    expect(cookieHeader(login)).toMatch(/SameSite=None/i);

    const rejectedRefresh = await app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      headers: {
        origin: 'https://other.example.test',
        cookie: registrationCookie.split(';')[0],
      },
    });
    expect(rejectedRefresh.statusCode).toBe(403);
    expect(rejectedRefresh.json()).toEqual({ code: 'FORBIDDEN', message: 'Origin not allowed' });

    const refresh = await app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      headers: {
        origin: productionOrigin,
        cookie: registrationCookie.split(';')[0],
      },
    });
    expect(refresh.statusCode).toBe(200);
    expect(refresh.json().accessToken).toBeTruthy();
    expect(refresh.headers['access-control-allow-credentials']).toBe('true');
  });

  it('keeps local refresh cookies Lax and non-Secure over the Vite proxy', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('COOKIE_SAME_SITE', 'lax');
    const localOrigin = 'http://localhost:5173';
    vi.stubEnv('CORS_ORIGIN', localOrigin);
    const app = await makeAuthApp();
    apps.push(app);

    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      headers: { origin: localOrigin },
      payload: { email: `local-cookie-${Date.now()}@example.test`, password: 'password123' },
    });
    expect(response.statusCode).toBe(201);
    const setCookie = cookieHeader(response);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    expect(setCookie).not.toMatch(/(?:^|;\s*)Secure(?:;|$)/i);
  });
});
