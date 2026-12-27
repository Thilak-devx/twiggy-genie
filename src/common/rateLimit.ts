import type { FastifyInstance } from 'fastify';

export interface FixedWindowPolicy {
  limit: number;
  windowMs: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterSeconds: number;
}

export const PUBLIC_AUTH_RATE_LIMITS: Readonly<Record<string, FixedWindowPolicy>> = {
  'POST /api/auth/login': { limit: 20, windowMs: 15 * 60 * 1000 },
  'POST /api/auth/register': { limit: 10, windowMs: 60 * 60 * 1000 },
  'POST /api/auth/refresh': { limit: 60, windowMs: 15 * 60 * 1000 },
};

/** Process-local IP throttling for the demo's public authentication routes. */
export class InMemoryFixedWindowRateLimiter {
  private readonly windows = new Map<string, { startedAt: number; count: number; windowMs: number }>();
  private checksSinceCleanup = 0;

  consume(key: string, policy: FixedWindowPolicy, now = Date.now()): RateLimitDecision {
    if (!key || !Number.isInteger(policy.limit) || policy.limit < 1 || policy.windowMs <= 0) {
      throw new Error('Rate limit key and positive policy values are required.');
    }

    const current = this.windows.get(key);
    if (!current || now - current.startedAt >= current.windowMs || now < current.startedAt) {
      this.windows.set(key, { startedAt: now, count: 1, windowMs: policy.windowMs });
      this.pruneExpired(now);
      return { allowed: true, retryAfterSeconds: 0 };
    }

    if (current.count >= policy.limit) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((current.startedAt + current.windowMs - now) / 1000)),
      };
    }

    current.count += 1;
    return { allowed: true, retryAfterSeconds: 0 };
  }

  private pruneExpired(now: number): void {
    this.checksSinceCleanup += 1;
    if (this.checksSinceCleanup < 128 && this.windows.size < 512) return;
    this.checksSinceCleanup = 0;
    for (const [key, value] of this.windows) {
      if (now - value.startedAt >= value.windowMs) this.windows.delete(key);
    }
  }
}

export interface PublicAuthRateLimitOptions {
  enabled?: boolean;
  policies?: Readonly<Record<string, FixedWindowPolicy>>;
  limiter?: InMemoryFixedWindowRateLimiter;
}

export async function registerPublicAuthRateLimit(
  app: FastifyInstance,
  options: PublicAuthRateLimitOptions = {},
): Promise<void> {
  const enabled = options.enabled ?? process.env.NODE_ENV === 'production';
  if (!enabled) return;

  const policies = options.policies ?? PUBLIC_AUTH_RATE_LIMITS;
  const limiter = options.limiter ?? new InMemoryFixedWindowRateLimiter();

  app.addHook('onRequest', async (request, reply) => {
    const path = request.url.split('?', 1)[0];
    const policy = policies[`${request.method} ${path}`];
    if (!policy) return;

    const decision = limiter.consume(`${request.method} ${path}:${request.ip}`, policy);
    if (decision.allowed) return;

    return reply
      .header('retry-after', String(decision.retryAfterSeconds))
      .code(429)
      .send({ code: 'RATE_LIMITED', message: 'Too many requests. Try again later.' });
  });
}
