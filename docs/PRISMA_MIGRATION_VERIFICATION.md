# Prisma Migration Verification

## Root cause

The project uses Prisma CLI and `@prisma/client` 5.22.0 from `package-lock.json`. The current PowerShell environment has `RUST_LOG=warn`. With that environment and a new disposable SQLite database, `npx prisma migrate deploy --schema prisma/schema.prisma` exits 1 after printing only `Error: Schema engine error:`. Setting `RUST_LOG=info` makes the same command apply the migration successfully.

This is an environment-sensitive Prisma schema-engine failure, not invalid SQL or an invalid migration directory. The behavior matches [Prisma issue #29355](https://github.com/prisma/orm/issues/29355), which reports `migrate deploy` failing with an empty schema-engine error when `RUST_LOG` overrides Prisma's default and succeeding with `RUST_LOG=info`. The issue attributes the behavior to the schema engine CLI allowing the process environment to override its default log level.

For Windows PowerShell, use this for migration commands:

```powershell
$env:RUST_LOG = 'info'
npx prisma migrate deploy --schema prisma/schema.prisma
```

Do not use this command against the existing development database until it has been baselined as described below.

## Existing database state

The configured SQLite file is `prisma/dev.db`. `prisma migrate status --schema prisma/schema.prisma` reports the initial migration as unapplied. Read-only SQLite inspection found no `_prisma_migrations` table, and the existing `confirmations` table lacks `cart_snapshot` and `approval_count` from the current Prisma schema. It is not managed by the committed migration history. Its state is consistent with an older `db push` or direct schema creation; SQLite does not retain enough history to prove which command created it. The test setup separately uses `prisma db push --skip-generate` for its test database.

The committed `20261225000000_initial_schema` migration creates the full current schema. Applying that file directly to this non-empty, older database is not a valid baseline. Marking it applied without first reconciling schema drift is also invalid.

## Disposable deployment results

Using Prisma 5.22.0 and the project schema:

- With the inherited `RUST_LOG=warn`, deploy to a fresh disposable file reproduced the empty schema-engine error and created no database file.
- With `RUST_LOG=info`, deploy created a fresh disposable SQLite database and applied `20261225000000_initial_schema`.
- `prisma migrate status` reported “Database schema is up to date”.
- `prisma migrate diff --from-url ... --to-schema-datamodel ... --exit-code` reported “No difference detected”.
- Read-only inspection found one successful `_prisma_migrations` row for `20261225000000_initial_schema` and the two Phase 4 confirmation columns.
- A copy of `prisma/dev.db` was used to verify the baseline flow. The generated schema delta was applied only to the copy, the diff then reported no difference, `migrate resolve --applied 20261225000000_initial_schema` succeeded on the copy, and `migrate status` plus `migrate deploy` reported up to date / no pending migrations. The source database SHA-256 was identical before and after.

The configured `prisma/dev.db` itself was never migrated, reset, deleted, or overwritten.

## Safe baseline procedure for `prisma/dev.db`

Run this only during a maintenance window with the application stopped. First create and verify a backup. Then generate the schema delta and inspect it. In this checkout the delta recreates `confirmations`, copies its existing columns, and adds `cart_snapshot` with default `{}` and `approval_count` with default `0`. If the generated SQL contains any other changes, stop and review them before proceeding.

```powershell
# Stop the application before copying the SQLite file.
$backup = "prisma/dev.db.before-migrate-$(Get-Date -Format 'yyyyMMdd-HHmmss').db"
Copy-Item -LiteralPath prisma/dev.db -Destination $backup
Get-FileHash -LiteralPath prisma/dev.db -Algorithm SHA256
Get-FileHash -LiteralPath $backup -Algorithm SHA256

$env:DATABASE_URL = 'file:./dev.db'
$env:RUST_LOG = 'info'
$delta = Join-Path $env:TEMP 'twiggy-dev-db-schema-delta.sql'
npx prisma migrate diff --from-url 'file:./prisma/dev.db' --to-schema-datamodel prisma/schema.prisma --script --output $delta
Get-Content -LiteralPath $delta
```

Only after reviewing that output and confirming the backup, apply the schema delta. Then verify the database matches the current schema before marking the initial migration as applied:

```powershell
npx prisma db execute --schema prisma/schema.prisma --file $delta
npx prisma migrate diff --from-url 'file:./prisma/dev.db' --to-schema-datamodel prisma/schema.prisma --exit-code
npx prisma migrate resolve --applied 20261225000000_initial_schema --schema prisma/schema.prisma
npx prisma migrate status --schema prisma/schema.prisma
npx prisma migrate deploy --schema prisma/schema.prisma
```

The `migrate diff` command must report no difference before `migrate resolve`. `migrate resolve` records the existing schema as matching the baseline; it does not apply the baseline SQL. After resolving it, `migrate deploy` should report no pending migrations. Keep the backup until status and application-level checks pass. This procedure was verified on a disposable copy only, not on `prisma/dev.db`.

## Exact commands used for the fresh disposable deployment

From the repository root in PowerShell, with the destination verified not to exist:

```powershell
$env:DATABASE_URL = 'file:./phase4-deploy-info.db'
$env:RUST_LOG = 'info'
npx prisma migrate deploy --schema prisma/schema.prisma
npx prisma migrate status --schema prisma/schema.prisma
npx prisma migrate diff --from-url 'file:./prisma/phase4-deploy-info.db' --to-schema-datamodel prisma/schema.prisma --exit-code
```

The same deploy command was also run with the original `RUST_LOG=warn` against a separate new disposable filename to reproduce the failure. Temporary databases and SQLite journal files created by these checks were removed. No database files, credentials, or secrets were added to Git.
