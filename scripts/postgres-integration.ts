import 'dotenv/config';
import { createRequire } from 'node:module';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createPrismaClient } from '../src/common/prisma';
import { assertDatabaseSchemaReady } from '../src/common/readiness';

type SafeTarget = { url: string; host: string; port: string; database: string };

function abort(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}

function parseDisposableTarget(value: string | undefined, label: string): SafeTarget {
  if (!value) abort(`Set TWIGGY_POSTGRES_TEST_${label}_URL to a disposable local PostgreSQL URL.`);
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    abort(`TWIGGY_POSTGRES_TEST_${label}_URL is not a valid PostgreSQL URL.`);
  }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
    abort(`TWIGGY_POSTGRES_TEST_${label}_URL must use PostgreSQL.`);
  }
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(parsed.hostname.toLowerCase())) {
    abort(`PostgreSQL integration is restricted to a loopback database host.`);
  }
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!/^twiggy_test_[a-z0-9_-]+$/i.test(database)) {
    abort(`The disposable database name must start with twiggy_test_.`);
  }
  return { url: value, host: parsed.hostname.toLowerCase(), port: parsed.port || '5432', database };
}

function sameDatabase(left: SafeTarget, right: SafeTarget): boolean {
  return left.host === right.host && left.port === right.port && left.database === right.database;
}

function rejectApplicationDatabaseTarget(testTarget: SafeTarget): void {
  for (const value of [process.env.DATABASE_URL, process.env.DIRECT_URL]) {
    if (!value) continue;
    try {
      const parsed = new URL(value);
      if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) continue;
      const appTarget: SafeTarget = {
        url: value,
        host: parsed.hostname.toLowerCase(),
        port: parsed.port || '5432',
        database: decodeURIComponent(parsed.pathname.replace(/^\//, '')),
      };
      if (sameDatabase(testTarget, appTarget)) abort('The disposable target matches the configured application database; refusing to continue.');
    } catch (error) {
      if (error instanceof Error && error.message.includes('refusing to continue')) throw error;
    }
  }
}

if (process.env.TWIGGY_ALLOW_DISPOSABLE_POSTGRES !== 'YES') {
  abort('Set TWIGGY_ALLOW_DISPOSABLE_POSTGRES=YES only after provisioning an empty local test database.');
}

const runtimeTarget = parseDisposableTarget(process.env.TWIGGY_POSTGRES_TEST_DATABASE_URL, 'DATABASE');
const directTarget = parseDisposableTarget(process.env.TWIGGY_POSTGRES_TEST_DIRECT_URL, 'DIRECT');
if (!sameDatabase(runtimeTarget, directTarget)) {
  abort('Runtime and direct PostgreSQL test URLs must refer to the same loopback database.');
}
rejectApplicationDatabaseTarget(runtimeTarget);

process.env.DATABASE_PROVIDER = 'postgresql';
process.env.DATABASE_URL = runtimeTarget.url;
process.env.DIRECT_URL = directTarget.url;
process.env.NODE_ENV = 'test';
process.env.AI_PROVIDER = 'mock';
process.env.TWIGGY_POSTGRES_INTEGRATION = '1';

const requireFromProject = createRequire(path.resolve(process.cwd(), 'package.json'));
const prismaCli = requireFromProject.resolve('prisma');
const vitestCli = requireFromProject.resolve('vitest/vitest.mjs');
const tsxCli = requireFromProject.resolve('tsx/cli');
const childEnv = { ...process.env };

function redact(text: string): string {
  return text
    .split(runtimeTarget.url).join('<redacted disposable PostgreSQL URL>')
    .split(directTarget.url).join('<redacted disposable PostgreSQL URL>')
    .replace(/postgres(?:ql)?:\/\/[^\s'"`]+/gi, '<redacted PostgreSQL URL>');
}

function runNode(script: string, args: string[], label: string): void {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: process.cwd(),
    env: childEnv,
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  });
  if (result.stdout) process.stdout.write(redact(result.stdout));
  if (result.stderr) process.stderr.write(redact(result.stderr));
  if (result.error || result.status !== 0) {
    abort(`${label} failed. The disposable database was not reset or deleted.`);
  }
}

function runPrisma(args: string[], label: string): void {
  runNode(prismaCli, args, label);
}

function verifyMigrationAndDrift(): void {
  runPrisma(['migrate', 'status', '--schema', 'prisma/postgres/schema.prisma'], 'PostgreSQL migration status');
  runPrisma([
    'migrate', 'diff',
    '--from-schema-datamodel', 'prisma/postgres/schema.prisma',
    '--to-schema-datasource', 'prisma/postgres/schema.prisma',
    '--exit-code',
  ], 'PostgreSQL schema drift check');
}

async function prepareEmptyDatabase(): Promise<void> {
  const client = createPrismaClient('postgresql');
  try {
    const tables = await client.$queryRawUnsafe<Array<{ table_name: string }>>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'`,
    );
    if (tables.length !== 0) {
      abort('Initialization requires an empty disposable database; no migration, seed, reset, or cleanup was performed.');
    }
  } finally {
    await client.$disconnect();
  }

  runPrisma(['migrate', 'deploy', '--schema', 'prisma/postgres/schema.prisma'], 'PostgreSQL baseline migration');
  verifyMigrationAndDrift();
  runNode(tsxCli, ['prisma/seed.ts'], 'PostgreSQL dataset seed');

  const seededClient = createPrismaClient('postgresql');
  try {
    const [restaurants, dishes] = await Promise.all([
      seededClient.restaurant.count(),
      seededClient.dish.count(),
    ]);
    if (restaurants !== 120 || dishes !== 3000) {
      abort(`PostgreSQL seed count mismatch: restaurants=${restaurants}, dishes=${dishes}.`);
    }
    await assertDatabaseSchemaReady(seededClient, 'postgresql');
    process.stdout.write('Disposable PostgreSQL migration, schema, and seed verification passed (120 restaurants, 3000 dishes).\n');
  } finally {
    await seededClient.$disconnect();
  }
}

async function runIntegrationSuite(): Promise<void> {
  verifyMigrationAndDrift();
  const client = createPrismaClient('postgresql');
  try {
    await assertDatabaseSchemaReady(client, 'postgresql');
    const [restaurants, dishes] = await Promise.all([
      client.restaurant.count(),
      client.dish.count(),
    ]);
    if (restaurants !== 120 || dishes !== 3000) {
      abort('PostgreSQL integration requires the verified dataset seed; no data was reset or deleted.');
    }
  } finally {
    await client.$disconnect();
  }
  runNode(vitestCli, ['run', 'tests/postgres.integration.test.ts'], 'PostgreSQL application integration suite');
}

const mode = process.argv[2];
async function main(): Promise<void> {
  if (mode === 'prepare') {
    await prepareEmptyDatabase();
  } else if (mode === 'integration') {
    await runIntegrationSuite();
  } else {
    abort('Usage: postgres-integration.ts prepare|integration');
  }
}

void main().catch(() => {
  process.stderr.write('PostgreSQL disposable verification failed. Database connection details were suppressed.\n');
  process.exitCode = 1;
});
