import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import {
  InMemoryFixedWindowRateLimiter,
  registerPublicAuthRateLimit,
} from '../src/common/rateLimit';

describe('demo public authentication rate limits', () => {
  it('counts by caller key, applies a fixed window, and resets after expiry', () => {
    const limiter = new InMemoryFixedWindowRateLimiter();
    const policy = { limit: 2, windowMs: 1000 };

    expect(limiter.consume('login:ip-a', policy, 1000).allowed).toBe(true);
    expect(limiter.consume('login:ip-a', policy, 1100).allowed).toBe(true);
    expect(limiter.consume('login:ip-a', policy, 1200)).toEqual({ allowed: false, retryAfterSeconds: 1 });
    expect(limiter.consume('login:ip-b', policy, 1200).allowed).toBe(true);
    expect(limiter.consume('login:ip-a', policy, 2000).allowed).toBe(true);
  });

  it('throttles public auth routes while leaving agent SSE and MCP outside this limiter', async () => {
    const app = Fastify();
    await registerPublicAuthRateLimit(app, {
      enabled: true,
      policies: { 'POST /api/auth/login': { limit: 1, windowMs: 60_000 } },
    });
    app.post('/api/auth/login', async () => ({ ok: true }));
    app.post('/api/agent/stream', async () => ({ ok: true }));
    app.all('/mcp', async () => ({ ok: true }));

    try {
      expect((await app.inject({ method: 'POST', url: '/api/auth/login' })).statusCode).toBe(200);
      const limited = await app.inject({ method: 'POST', url: '/api/auth/login' });
      expect(limited.statusCode).toBe(429);
      expect(limited.headers['retry-after']).toBeTruthy();
      expect(limited.json()).toEqual({ code: 'RATE_LIMITED', message: 'Too many requests. Try again later.' });
      expect((await app.inject({ method: 'POST', url: '/api/agent/stream' })).statusCode).toBe(200);
      expect((await app.inject({ method: 'POST', url: '/mcp' })).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});
