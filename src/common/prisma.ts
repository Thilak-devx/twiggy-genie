/**
 * Prisma Client Singleton
 * Ensures single instance across the application
 * Supports runtime reconfiguration for testing
 */

import { createRequire } from 'node:module';
import path from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { getDatabaseProvider, type DatabaseProvider } from './config';

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

let _prisma: PrismaClient | null = null;

type PrismaClientConstructor = new (options?: any) => PrismaClient;

const requireFromProject = createRequire(path.resolve(process.cwd(), 'package.json'));

function getPrismaClientConstructor(provider: DatabaseProvider): PrismaClientConstructor {
  if (provider === 'sqlite') {
    const sqliteModule = requireFromProject('@prisma/client') as { PrismaClient?: PrismaClientConstructor };
    if (!sqliteModule.PrismaClient) {
      throw new Error('SQLite Prisma Client is unavailable. Run npm run prisma:generate:sqlite.');
    }
    return sqliteModule.PrismaClient;
  }

  try {
    const postgresClientPath = path.resolve(process.cwd(), 'node_modules/.prisma/client-postgres');
    const postgresModule = requireFromProject(postgresClientPath) as { PrismaClient?: PrismaClientConstructor };
    if (!postgresModule.PrismaClient) throw new Error();
    return postgresModule.PrismaClient;
  } catch {
    throw new Error('PostgreSQL is selected, but its Prisma Client is unavailable. Run npm run prisma:generate:postgres before starting.');
  }
}

/** Create a provider-specific client without connecting to the database. */
export function createPrismaClient(provider: DatabaseProvider = getDatabaseProvider()): PrismaClient {
  const PrismaClientForProvider = getPrismaClientConstructor(provider);
  return new PrismaClientForProvider({
    log: process.env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error'],
  });
}

export function getPrismaClient(): PrismaClient {
  if (!_prisma) {
    const provider = getDatabaseProvider();
    _prisma = (provider === 'sqlite' ? globalForPrisma.prisma : undefined)
      ?? createPrismaClient(provider);
    
    if (provider === 'sqlite' && process.env.NODE_ENV !== 'production') {
      globalForPrisma.prisma = _prisma;
    }
  }
  return _prisma;
}

export function setPrismaClient(client: PrismaClient): void {
  _prisma = client;
  if (process.env.NODE_ENV !== 'production') {
    globalForPrisma.prisma = client;
  }
}

export function resetPrismaClient(): void {
  if (_prisma) {
    _prisma.$disconnect();
    _prisma = null;
  }
}

// Default export for backward compatibility
const prismaProxy = new Proxy({} as PrismaClient, {
  get(_target, prop: string | symbol) {
    const client = getPrismaClient();
    return (client as any)[prop];
  },
});

export const prisma = prismaProxy as PrismaClient;
export default prisma;
