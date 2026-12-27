import { PrismaClient } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { buildApp } from '../src/server';
import { setPrismaClient } from '../src/common/prisma';
import { assertDatabaseSchemaReady, inspectDatabaseSchema, REQUIRED_SCHEMA_COLUMNS } from '../src/common/readiness';
import type { FastifyInstance } from 'fastify';
import { testPrisma } from './setup';

type FixtureOptions = { omitTable?: string; omitColumn?: { table: string; column: string }; brokenPath?: boolean };

async function withDisposableSchema<T>(options: FixtureOptions, run: (client: PrismaClient) => Promise<T>): Promise<T> {
  const directory = fs.mkdtempSync(path.join(process.cwd(), 'prisma', '.runtime-readiness-'));
  const relativeDatabasePath = options.brokenPath
    ? `./${path.basename(directory)}/missing/readiness.db`
    : `./${path.basename(directory)}/readiness.db`;
  const client = new PrismaClient({
    datasources: { db: { url: `file:${relativeDatabasePath}` } },
    log: ['error'],
  });

  try {
    if (!options.brokenPath) {
      for (const [table, columns] of Object.entries(REQUIRED_SCHEMA_COLUMNS)) {
        if (table === options.omitTable) continue;
        const presentColumns = columns.filter((column) => (
          options.omitColumn?.table !== table || options.omitColumn.column !== column
        ));
        const definitions = presentColumns.map((column) => `"${column}" TEXT`).join(', ');
        await client.$executeRawUnsafe(`CREATE TABLE "${table}" (${definitions})`);
      }
    }
    return await run(client);
  } finally {
    await client.$disconnect();
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

describe('database schema readiness', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
  });

  afterAll(async () => {
    setPrismaClient(testPrisma);
    await app.close();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    setPrismaClient(testPrisma);
  });

  it('keeps /health as process liveness', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: 'ok' });
  });

  it('returns ready from /ready when the migrated test schema is complete', async () => {
    const response = await app.inject({ method: 'GET', url: '/ready' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ready' });
  });

  it('reports ready when every required model table and column exists, even with no rows', async () => {
    expect(Object.keys(REQUIRED_SCHEMA_COLUMNS)).toHaveLength(10);
    expect(Object.values(REQUIRED_SCHEMA_COLUMNS).reduce((sum, columns) => sum + columns.length, 0)).toBe(82);
    await withDisposableSchema({}, async (client) => {
      const issues = await inspectDatabaseSchema(client);
      expect(issues).toEqual({ missingTables: [], missingColumns: {}, connectionFailed: false });
      await expect(assertDatabaseSchemaReady(client)).resolves.toBeUndefined();
    });
  });

  it.each([
    ['Profile.lat', 'profiles', 'lat'],
    ['Profile.lng', 'profiles', 'lng'],
    ['Restaurant.description', 'restaurants', 'description'],
    ['Restaurant.lat', 'restaurants', 'lat'],
    ['Restaurant.lng', 'restaurants', 'lng'],
    ['Restaurant.rating', 'restaurants', 'rating'],
    ['Restaurant.openHours', 'restaurants', 'open_hours'],
    ['Dish.spiceLevel', 'dishes', 'spice_level'],
    ['Dish.prepMinutes', 'dishes', 'prep_minutes'],
    ['Dish.rating', 'dishes', 'rating'],
    ['Confirmation.cartId', 'confirmations', 'cart_id'],
    ['Confirmation.userId', 'confirmations', 'user_id'],
    ['Confirmation.total', 'confirmations', 'total'],
  ])('detects a missing required column: %s', async (_field, table, column) => {
    await withDisposableSchema({ omitColumn: { table, column } }, async (client) => {
      const issues = await inspectDatabaseSchema(client);
      expect(issues.connectionFailed).toBe(false);
      expect(issues.missingTables).toEqual([]);
      expect(issues.missingColumns[table]).toContain(column);
    });
  });

  it('detects a missing required table', async () => {
    await withDisposableSchema({ omitTable: 'orders' }, async (client) => {
      const issues = await inspectDatabaseSchema(client);
      expect(issues.missingTables).toContain('orders');
    });
  });

  it('returns a generic not-ready response for an incomplete schema', async () => {
    await withDisposableSchema({ omitColumn: { table: 'profiles', column: 'lat' } }, async (client) => {
      setPrismaClient(client);
      try {
        const response = await app.inject({ method: 'GET', url: '/ready' });
        expect(response.statusCode).toBe(503);
        expect(response.json()).toEqual({ status: 'not_ready' });
        expect(response.body).not.toMatch(/profiles|lat|sqlite|prisma|runtime-readiness/i);
      } finally {
        setPrismaClient(testPrisma);
      }
    });
  });

  it('treats database connection failure as not ready without exposing driver details', async () => {
    await withDisposableSchema({ brokenPath: true }, async (client) => {
      const issues = await inspectDatabaseSchema(client);
      expect(issues).toEqual({ missingTables: [], missingColumns: {}, connectionFailed: true });

      setPrismaClient(client);
      try {
        const response = await app.inject({ method: 'GET', url: '/ready' });
        expect(response.statusCode).toBe(503);
        expect(response.json()).toEqual({ status: 'not_ready' });
        expect(response.body).not.toMatch(/unable to open|sqlite|prisma|runtime-readiness/i);
      } finally {
        setPrismaClient(testPrisma);
      }
    });
  });

  function postgresMetadataClient(options: { missingTable?: string; missingColumn?: { table: string; column: string }; fail?: boolean } = {}) {
    const query = vi.fn(async (sql: string, ...parameters: unknown[]) => {
      if (options.fail) throw new Error('postgres connection details must not escape');
      if (sql.startsWith('SELECT 1')) return [{ ready: 1 }];
      if (!sql.includes('information_schema.columns')) throw new Error('unexpected metadata query');
      const tableNames = parameters as string[];
      return tableNames
        .filter((table) => table !== options.missingTable)
        .flatMap((table) => (REQUIRED_SCHEMA_COLUMNS[table as keyof typeof REQUIRED_SCHEMA_COLUMNS] ?? [])
          .filter((column) => options.missingColumn?.table !== table || options.missingColumn.column !== column)
          .map((column) => ({ table_name: table, column_name: column })));
    });
    return { client: { $queryRawUnsafe: query } as any, query };
  }

  it('checks PostgreSQL information_schema metadata for all 10 tables and 82 columns', async () => {
    const { client, query } = postgresMetadataClient();
    await expect(inspectDatabaseSchema(client, 'postgresql')).resolves.toEqual({
      missingTables: [], missingColumns: {}, connectionFailed: false,
    });
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1][0]).toContain('information_schema.columns');
    expect(query.mock.calls[1].slice(1)).toEqual(Object.keys(REQUIRED_SCHEMA_COLUMNS));
  });

  it('detects missing PostgreSQL tables and application-required columns', async () => {
    const missingTableClient = postgresMetadataClient({ missingTable: 'orders' }).client;
    const missingTable = await inspectDatabaseSchema(missingTableClient, 'postgresql');
    expect(missingTable.missingTables).toContain('orders');

    const missingColumnClient = postgresMetadataClient({
      missingColumn: { table: 'profiles', column: 'lat' },
    }).client;
    const missingColumn = await inspectDatabaseSchema(missingColumnClient, 'postgresql');
    expect(missingColumn.missingColumns.profiles).toContain('lat');
  });

  it('returns the same generic HTTP not-ready response for PostgreSQL metadata failures', async () => {
    const { client } = postgresMetadataClient({ fail: true });
    vi.stubEnv('DATABASE_PROVIDER', 'postgresql');
    setPrismaClient(client);

    const response = await app.inject({ method: 'GET', url: '/ready' });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ status: 'not_ready' });
    expect(response.body).not.toMatch(/postgres connection details|database_url|password|schema/i);
  });
});
