import type { PrismaClient } from '@prisma/client';
import prisma from './prisma';
import { getDatabaseProvider, type DatabaseProvider } from './config';

/**
 * Required physical SQLite columns for the application. This contract mirrors
 * every scalar field in prisma/schema.prisma, including fields introduced by
 * the committed add_profile_city migration. Relation fields are represented by
 * their scalar foreign-key columns.
 *
 * Extra columns are allowed so additive, backward-compatible schema changes do
 * not make an otherwise usable instance unready. Migration history is checked
 * separately by Prisma migrate status/deploy; it is not a substitute for this
 * physical schema check (and is not required for databases initialized by
 * another supported workflow such as db push).
 */
export const REQUIRED_SCHEMA_COLUMNS = {
  users: ['id', 'email', 'passwordHash', 'createdAt', 'updatedAt'],
  profiles: [
    'id', 'userId', 'address', 'city', 'lat', 'lng', 'diet', 'allergens',
    'defaultBudget', 'createdAt', 'updatedAt',
  ],
  restaurants: [
    'id', 'name', 'city', 'cuisine', 'description', 'lat', 'lng', 'rating',
    'open_hours', 'is_open', 'price_band', 'createdAt', 'updatedAt',
  ],
  dishes: [
    'id', 'restaurant_id', 'name', 'veg_type', 'jain_friendly', 'spice_level',
    'allergens', 'price', 'prep_minutes', 'rating', 'createdAt', 'updatedAt',
  ],
  carts: ['id', 'user_id', 'restaurant_id', 'status', 'createdAt', 'updatedAt'],
  cart_items: ['id', 'cart_id', 'dish_id', 'quantity'],
  confirmations: [
    'id', 'cart_id', 'user_id', 'total', 'cart_snapshot', 'expires_at',
    'requires_reconfirmation', 'status', 'approval_count', 'createdAt', 'updatedAt',
  ],
  orders: [
    'id', 'user_id', 'cart_id', 'confirmation_id', 'status', 'total',
    'eta_minutes', 'createdAt', 'updatedAt',
  ],
  conversations: ['id', 'user_id', 'title', 'createdAt', 'updatedAt'],
  conversation_turns: ['id', 'conversation_id', 'role', 'content', 'tool_calls', 'createdAt'],
} as const satisfies Record<string, readonly string[]>;

type SqliteColumn = { name: string };
type PostgresColumn = { table_name: string; column_name: string };
type SchemaQueryClient = Pick<PrismaClient, '$queryRawUnsafe'>;

export type DatabaseSchemaIssues = {
  missingTables: string[];
  missingColumns: Record<string, string[]>;
  connectionFailed: boolean;
};

/**
 * Inspect SQLite metadata directly. This works with empty tables and catches
 * missing columns even when the table has no rows. Table identifiers come only
 * from the static contract above; no request data is interpolated into SQL.
 */
export async function inspectDatabaseSchema(
  client: SchemaQueryClient = prisma,
  provider: DatabaseProvider = getDatabaseProvider(),
): Promise<DatabaseSchemaIssues> {
  try {
    // Fail once before issuing one metadata query per table. This keeps a
    // disconnected database from producing a burst of duplicate driver errors.
    await client.$queryRawUnsafe<Array<{ ready: number }>>('SELECT 1 AS ready');
    const tables = Object.keys(REQUIRED_SCHEMA_COLUMNS);
    const columnsByTable = new Map<string, Set<string>>();

    if (provider === 'sqlite') {
      await Promise.all(
        Object.entries(REQUIRED_SCHEMA_COLUMNS).map(async ([table]) => {
          const rows = await client.$queryRawUnsafe<SqliteColumn[]>(
            `PRAGMA table_info("${table}")`,
          );
          columnsByTable.set(table, new Set(rows.map((column) => column.name.toLowerCase())));
        }),
      );
    } else {
      // The table names are a fixed application contract. Values are still
      // bound as parameters so this remains safe if the contract changes.
      const placeholders = tables.map((_table, index) => `$${index + 1}`).join(', ');
      const rows = await client.$queryRawUnsafe<PostgresColumn[]>(
        `SELECT table_name, column_name
         FROM information_schema.columns
         WHERE table_schema = current_schema()
           AND table_name IN (${placeholders})`,
        ...tables,
      );
      for (const row of rows) {
        const existing = columnsByTable.get(row.table_name) ?? new Set<string>();
        existing.add(row.column_name.toLowerCase());
        columnsByTable.set(row.table_name, existing);
      }
    }

    const metadata = Object.entries(REQUIRED_SCHEMA_COLUMNS).map(([table, requiredColumns]) => {
      const actual = columnsByTable.get(table) ?? new Set<string>();
      return {
        table,
        missingColumns: requiredColumns.filter((column) => !actual.has(column.toLowerCase())),
        exists: actual.size > 0,
      };
    });

    const missingTables = metadata.filter((entry) => !entry.exists).map((entry) => entry.table);
    const missingColumns = Object.fromEntries(
      metadata
        .filter((entry) => entry.exists && entry.missingColumns.length > 0)
        .map((entry) => [entry.table, entry.missingColumns]),
    );

    return { missingTables, missingColumns, connectionFailed: false };
  } catch {
    // Keep SQL text, filesystem paths, and driver details out of readiness
    // responses and callers that only need to decide whether the app can serve.
    return { missingTables: [], missingColumns: {}, connectionFailed: true };
  }
}

export async function assertDatabaseSchemaReady(
  client: SchemaQueryClient = prisma,
  provider: DatabaseProvider = getDatabaseProvider(),
): Promise<void> {
  const issues = await inspectDatabaseSchema(client, provider);
  if (issues.connectionFailed || issues.missingTables.length > 0 || Object.keys(issues.missingColumns).length > 0) {
    throw new Error('Database schema is not ready');
  }
}
