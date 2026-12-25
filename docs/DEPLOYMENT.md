# Deployment preparation

This guide prepares a deployment without selecting a hosting vendor or creating a billing obligation. No production deployment or existing-database migration is performed by these steps.

## Production prerequisites

- Node.js 20+ and an environment that can run the compiled Fastify application.
- Persistent storage for SQLite and a single application instance. The schema is SQLite-only; it does not accept PostgreSQL URLs.
- One HTTPS site/reverse proxy for the frontend and backend, or an explicitly configured frontend origin.
- A long random `JWT_SECRET` (at least 32 characters) stored in the deployment secret manager.
- `DATABASE_URL` pointed at a new or reviewed SQLite database on durable storage.
- `CORS_ORIGIN` set to exactly the frontend origin, without a path or trailing slash.
- Optional Groq `AI_API_KEY` only if live agent calls are expected. `AI_PROVIDER=groq` and `AI_MODEL` must identify a Groq-supported model. Do not configure an alternate provider; this build does not implement one.
- `MCP_SERVER_URL` reachable by the backend agent and resolving to this application's `/mcp` endpoint. Keep it on a private/internal address when possible.

The entry point loads `.env` for local use. In a deployment, inject the variables through the platform environment/secret facility. Never put real values in `.env.example`, source control, command output, or support logs.

## Database and safe migration procedure

For a genuinely new database target:

1. Create a durable SQLite volume/file and record the target `DATABASE_URL` in the deployment environment.
2. Confirm the target path, environment, and backup/restore path with the database owner. Do not reuse `prisma/dev.db` or a user's existing database as a deployment target.
3. In staging, use the exact app artifact and environment shape. Verify `npx prisma migrate status --schema prisma/schema.prisma` and inspect which database URL is selected without printing its credential-bearing value.
4. Back up the empty target (or take a provider snapshot), then generate the client and deploy committed migrations:

```powershell
npm ci
npm run prisma:generate
$env:RUST_LOG = 'info'
npx prisma migrate deploy --schema prisma/schema.prisma
npx prisma migrate status --schema prisma/schema.prisma
```

The `RUST_LOG=info` setting is needed for the verified Prisma 5.22.0 Windows empty schema-engine failure when the inherited value is `warn`. On a non-Windows host, use the same pinned Prisma version and inspect the command result normally.

5. Seed only a new demo database if the deployment needs the included restaurant and dish catalogue:

```powershell
npm run db:seed
```

Do not run `prisma migrate reset`, `prisma db push`, or `npm run db:reset` against a populated deployment database. `migrate deploy` is not a substitute for reviewing the destination. If a database already has tables but no `_prisma_migrations` history, stop and follow the reviewed baseline process in [`PRISMA_MIGRATION_VERIFICATION.md`](PRISMA_MIGRATION_VERIFICATION.md) on a copy first. The documented existing local database baseline has not been applied to the source database.

For every schema change, test migration deploy on an isolated staging copy before production. Preserve both the SQLite file and migration history in the same backup. Do not manually edit `_prisma_migrations` to conceal drift.

## Build and startup

From a clean checkout with the reviewed environment:

```powershell
npm ci
npm run build
npm run build:frontend
npm start
```

`npm start` runs `dist/index.js` and binds to `HOST`/`PORT` (defaults `0.0.0.0:3000`). Host the generated `dist-frontend` assets on the same site or configure the reverse proxy to route `/api/*` and `/mcp` to the Fastify process. Keep `MCP_SERVER_URL` aligned with the backend path reachable from that process. Do not expose any token or API key in frontend build variables.

The current order lifecycle simulator is process-local. Run one instance only. Multiple workers could advance the same order independently; persistent scheduling/locking would be needed before horizontal scaling.

## Routes and verification

- `GET /health`: process liveness only.
- `GET /ready`: Prisma database connectivity; returns 503 when the query fails.
- `/api/*`: authenticated application API where required.
- `/mcp`: official Streamable HTTP endpoint. Include a valid access token in `Authorization: Bearer ...` for MCP protocol requests.
- `/api/agent/stream`: authenticated SSE agent entry point; requires configured Groq credentials when a real model call is requested.

After startup, check `/health` and `/ready` from the same network path used by the deployment probe. Then verify registration/login in a disposable account, restaurant search/menu, cart preview, a low-value approval/order, and (in a disposable staging database) a high-value two-approval flow. A successful liveness response is not proof of valid Groq credentials. Model availability and live inference require separate provider checks.

## Rollback

1. Stop routing new traffic and stop the application process.
2. Preserve logs and the failed database file for diagnosis; do not reset or overwrite it.
3. Restore the pre-deploy SQLite file and its matching migration history from the same verified backup/snapshot into a separate recovery location.
4. Start the prior known-good application artifact against that restored copy and verify `/health`, `/ready`, and a disposable account flow.
5. Reopen traffic only after the database and application versions are consistent. Keep the failed copy until the issue is understood.

This rollback is a restore procedure, not a guarantee that every future schema change is reversible. No down migrations are supplied. A real production incident should follow the operator's approved backup and incident process.

## Current readiness blockers

- A specific host, domain, persistent volume, backup policy, and secret manager remain operator choices.
- Existing `prisma/dev.db` has schema drift and no migration history; it is not deployment-ready without the separately reviewed copy-first baseline procedure.
- SQLite and the in-process simulator limit the app to one durable instance.
- No rate limiter/account lockout is configured.
- Groq credentials, model availability, actual live tool calls, and live costs are not confirmed by an offline build/test result.
- The current agent provides SSE progress events but waits for non-streaming Groq completions before emitting generated text.
