import { describe, expect, it } from 'vitest';
import { getRefreshCookieOptions, validateProductionEnvironment } from '../src/common/config';

const validProductionEnvironment = {
  NODE_ENV: 'production',
  DATABASE_PROVIDER: 'postgresql',
  JWT_SECRET: 'a-long-private-random-value-used-only-by-this-test-2026',
  DATABASE_URL: 'postgresql://twiggy.test/db?schema=public',
  DIRECT_URL: 'postgresql://twiggy.test/db?schema=public',
  CORS_ORIGIN: 'https://twiggy.example.org',
  COOKIE_SAME_SITE: 'none',
  AI_PROVIDER: 'groq',
  AI_API_KEY: 'test-only-key-not-a-real-credential',
  AI_MODEL: 'openai/gpt-oss-120b',
  MCP_SERVER_URL: 'http://127.0.0.1:3000/mcp',
};

describe('production environment validation', () => {
  it('accepts the required production configuration', () => {
    expect(() => validateProductionEnvironment(validProductionEnvironment)).not.toThrow();
  });

  it.each([
    ['missing JWT secret', { JWT_SECRET: '' }],
    ['placeholder JWT secret', { JWT_SECRET: 'your-super-secret-jwt-key-change-in-production-min-32-chars' }],
    ['short JWT secret', { JWT_SECRET: 'too-short' }],
    ['missing database provider', { DATABASE_PROVIDER: '' }],
    ['SQLite provider in production', { DATABASE_PROVIDER: 'sqlite' }],
    ['unsupported database provider', { DATABASE_PROVIDER: 'mysql' }],
    ['missing database URL', { DATABASE_URL: '' }],
    ['non-PostgreSQL runtime URL', { DATABASE_URL: 'file:./production.db' }],
    ['missing direct migration URL', { DIRECT_URL: '' }],
    ['non-PostgreSQL migration URL', { DIRECT_URL: 'file:./production.db' }],
    ['missing CORS origin', { CORS_ORIGIN: '' }],
    ['wildcard CORS origin', { CORS_ORIGIN: '*' }],
    ['CORS path', { CORS_ORIGIN: 'https://twiggy.example.org/app' }],
    ['production refresh cookie is not cross-origin compatible', { COOKIE_SAME_SITE: 'lax' }],
    ['invalid refresh cookie policy', { COOKIE_SAME_SITE: 'invalid' }],
    ['unsupported provider', { AI_PROVIDER: 'openai' }],
    ['missing live provider credential', { AI_API_KEY: '' }],
    ['missing MCP URL', { MCP_SERVER_URL: '' }],
    ['MCP URL without the exact endpoint', { MCP_SERVER_URL: 'https://twiggy.example.org/' }],
    ['MCP URL containing credential-like URL information', { MCP_SERVER_URL: 'https://user:pass@twiggy.example.org/mcp' }],
    ['empty configured model', { AI_MODEL: '   ' }],
  ])('rejects %s without revealing configuration values', (_caseName, override) => {
    expect(() => validateProductionEnvironment({ ...validProductionEnvironment, ...override })).toThrow();
  });

  it('allows production mock mode without live provider credentials', () => {
    const { AI_API_KEY: _key, MCP_SERVER_URL: _mcp, ...base } = validProductionEnvironment;
    expect(() => validateProductionEnvironment({ ...base, AI_PROVIDER: 'mock' })).not.toThrow();
  });

  it('does not impose production settings in development or test', () => {
    expect(() => validateProductionEnvironment({ NODE_ENV: 'test' })).not.toThrow();
  });
});

describe('refresh cookie policy', () => {
  it('uses local non-Secure Lax cookies by default', () => {
    expect(getRefreshCookieOptions({ NODE_ENV: 'development' })).toEqual({
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      path: '/',
      maxAge: 604800,
    });
  });

  it('requires Secure SameSite=None cookies for production cross-origin auth', () => {
    expect(getRefreshCookieOptions({ NODE_ENV: 'production' })).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/',
    });
    expect(() => getRefreshCookieOptions({ NODE_ENV: 'production', COOKIE_SAME_SITE: 'lax' })).toThrow(/COOKIE_SAME_SITE=none/);
    expect(() => getRefreshCookieOptions({ NODE_ENV: 'development', COOKIE_SAME_SITE: 'none' })).toThrow(/requires production HTTPS/);
  });
});
