import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
});
