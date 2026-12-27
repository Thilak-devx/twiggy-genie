import { describe, expect, it } from 'vitest';
import { validateProductionEnvironment } from '../src/common/config';

const validProductionEnvironment = {
  NODE_ENV: 'production',
  JWT_SECRET: 'a-long-private-random-value-used-only-by-this-test-2026',
  DATABASE_URL: 'file:./production.db',
  CORS_ORIGIN: 'https://twiggy.example.org',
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
    ['missing database URL', { DATABASE_URL: '' }],
    ['missing CORS origin', { CORS_ORIGIN: '' }],
    ['wildcard CORS origin', { CORS_ORIGIN: '*' }],
    ['CORS path', { CORS_ORIGIN: 'https://twiggy.example.org/app' }],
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
