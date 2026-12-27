import { afterEach, describe, expect, it } from 'vitest';
import { createPrismaClient } from '../src/common/prisma';
import { getDatabaseProvider } from '../src/common/config';

const createdClients: Array<{ $disconnect: () => Promise<void> }> = [];

afterEach(async () => {
  await Promise.all(createdClients.splice(0).map((client) => client.$disconnect()));
});

describe('Prisma database provider selection', () => {
  it('keeps SQLite as the local/test default when no provider is configured', () => {
    expect(getDatabaseProvider({ NODE_ENV: 'test' })).toBe('sqlite');
  });

  it('accepts explicit SQLite selection outside production', () => {
    expect(getDatabaseProvider({ NODE_ENV: 'development', DATABASE_PROVIDER: 'sqlite' })).toBe('sqlite');
  });

  it('accepts explicit PostgreSQL selection', () => {
    expect(getDatabaseProvider({ NODE_ENV: 'test', DATABASE_PROVIDER: 'postgresql' })).toBe('postgresql');
  });

  it.each([
    ['unknown provider', { NODE_ENV: 'test', DATABASE_PROVIDER: 'mysql' }],
    ['missing production provider', { NODE_ENV: 'production' }],
    ['SQLite in production', { NODE_ENV: 'production', DATABASE_PROVIDER: 'sqlite' }],
  ])('rejects %s without falling back to SQLite', (_label, env) => {
    expect(() => getDatabaseProvider(env)).toThrow(/DATABASE_PROVIDER/);
  });

  it('resolves the generated client matching each provider without connecting', () => {
    const sqlite = createPrismaClient('sqlite') as any;
    const postgres = createPrismaClient('postgresql') as any;
    createdClients.push(sqlite, postgres);

    expect(sqlite._engineConfig.activeProvider).toBe('sqlite');
    expect(postgres._engineConfig.activeProvider).toBe('postgresql');
  });
});
