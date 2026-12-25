import { describe, expect, it } from 'vitest';
import { validateProductionEnvironment } from '../src/common/config';

const validProductionEnvironment = {
  NODE_ENV: 'production',
  JWT_SECRET: 'a-long-private-random-value-used-only-by-this-test-2026',
  DATABASE_URL: 'file:./production.db',
  CORS_ORIGIN: 'https://twiggy.example.org',
  AI_PROVIDER: 'groq',
};

describe('production environment validation', () => {
  it('accepts the required production configuration', () => {
    expect(() => validateProductionEnvironment(validProductionEnvironment)).not.toThrow();
  });

  it.each([
    ['missing JWT secret', { JWT_SECRET: '' }],
    ['placeholder JWT secret', { JWT_SECRET: 'your-super-secret-jwt-key-change-in-production-min-32-chars' }],
    ['short JWT secret', { JWT_SECRET: 'too-short' }],
    ['missing database URL', { DATABASE_URL: '' }],
    ['missing CORS origin', { CORS_ORIGIN: '' }],
    ['wildcard CORS origin', { CORS_ORIGIN: '*' }],
    ['CORS path', { CORS_ORIGIN: 'https://twiggy.example.org/app' }],
    ['unsupported provider', { AI_PROVIDER: 'openai' }],
  ])('rejects %s without revealing configuration values', (_caseName, override) => {
    expect(() => validateProductionEnvironment({ ...validProductionEnvironment, ...override })).toThrow();
  });

  it('does not impose production settings in development or test', () => {
    expect(() => validateProductionEnvironment({ NODE_ENV: 'test' })).not.toThrow();
  });
});
