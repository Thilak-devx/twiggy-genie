# Disposable PostgreSQL Integration Checks

These checks are opt-in. They only accept loopback PostgreSQL URLs whose database name starts with `twiggy_test_`. The runtime and direct URLs must refer to the same local database. The runner refuses to target the configured application `DATABASE_URL` or `DIRECT_URL`.

The workflow never drops, resets, or deletes a database. `postgres:test:prepare` first verifies that the target has no tables, applies the PostgreSQL baseline migration, checks migration status and schema drift, then runs the existing seed script and verifies 120 restaurants and 3,000 dishes. If the database is not empty, preparation stops before migrations or seeding. Use a newly provisioned disposable database for preparation.

Set these variables in the current shell. Do not put test credentials in source control:

```powershell
$env:TWIGGY_ALLOW_DISPOSABLE_POSTGRES = 'YES'
$env:TWIGGY_POSTGRES_TEST_DATABASE_URL = '<loopback PostgreSQL URL for twiggy_test_<unique-name>>'
$env:TWIGGY_POSTGRES_TEST_DIRECT_URL = '<direct loopback URL for the same database>'
npm run postgres:test:prepare
npm run test:postgres
```

`test:postgres` is read-only with respect to migrations and seeding: it checks migration status, compares the live schema to `prisma/postgres/schema.prisma`, verifies the seed counts, then runs `tests/postgres.integration.test.ts`. The integration tests create unique simulated users, carts, confirmations, and orders in that disposable database. They do not delete existing rows. Repeated runs are non-destructive, but create additional uniquely identified test records.

The checks exercise PostgreSQL readiness, auth/profile, restaurant and menu retrieval, cart guardrails, regular and high-value approvals, replay/concurrent placement, lifecycle CAS, cancellation/tracking ownership, and the official MCP client with all eight tools. The regular `npm test` suite does not connect to PostgreSQL; it reports the opt-in integration tests as skipped unless launched through `npm run test:postgres`.

When local PostgreSQL is unavailable, do not set these variables to a hosted database. Schema validation and generated-client checks are not PostgreSQL runtime integration evidence.
