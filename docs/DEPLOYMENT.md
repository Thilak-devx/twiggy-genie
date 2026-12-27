# Deployment preparation

This guide prepares a controlled hackathon demo deployment without selecting a hosting vendor or creating a billing obligation. Twiggy Genie simulates commerce and order lifecycle only: it does not integrate with restaurants, process payments, dispatch couriers, or fulfill food orders. No production deployment or existing-database migration is performed by these steps.

## Production prerequisites

- Node.js 20+ and an environment that can run the compiled Fastify application.
- Persistent storage for SQLite and a single application instance. The schema is SQLite-only; it does not accept PostgreSQL URLs.
- One HTTPS site/reverse proxy for the frontend and backend, or an explicitly configured frontend origin.
- A long random `JWT_SECRET` (at least 32 characters) stored in the deployment secret manager.
- `DATABASE_URL` pointed at a new or reviewed SQLite database on durable storage.
- `CORS_ORIGIN` set to exactly the frontend origin, without a path or trailing slash.
- For live agent mode, `AI_PROVIDER=groq`, a non-empty `AI_API_KEY`, and `MCP_SERVER_URL` are required at startup. `AI_MODEL` may use the built-in default or name a model enabled for the account. `MCP_SERVER_URL` must be an HTTP(S) URL for this application's exact `/mcp` path and reachable by the backend agent. Keep it on a private/internal address when possible. Mock mode is suitable for deterministic offline/demo operation and makes no provider requests.
- Optional `TRUST_PROXY` as comma-separated trusted IP/CIDR entries when the app is behind a reverse proxy. Configure it only if the proxy removes untrusted forwarded-address headers and writes its own. Do not use a broad trust setting for directly reachable app servers.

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

`npm start` runs `dist/index.js` and binds to `HOST`/`PORT` (defaults `0.0.0.0:3000`). Host the generated `dist-frontend` assets on the same site or configure the reverse proxy to route `/api/*` and `/mcp` to the Fastify process. Keep `MCP_SERVER_URL` aligned with the backend path reachable from that process. Do not expose any token or API key in frontend build variables. The backend must run as one persistent process with its SQLite file on a durable persistent volume mounted at the configured database path. Ephemeral serverless instances and multiple app replicas are not supported by this SQLite plus in-process simulator design.

The order lifecycle simulator is process-local. Run one instance only: conditional updates prevent stale writes, but multiple instances can still advance successive lifecycle stages faster than intended. Distributed scheduling and coordination would be needed before horizontal scaling.

## Routes and verification

- `GET /health`: process liveness only.
- `GET /ready`: verifies connectivity and required schema fields across application models; returns a generic 503 when a required query fails. It makes no AI calls.
- `/api/*`: authenticated application API where required.
- `/mcp`: official Streamable HTTP endpoint. Include a valid access token in `Authorization: Bearer ...` for MCP protocol requests.
- `/api/agent/stream`: authenticated SSE agent entry point; requires configured Groq credentials when a real model call is requested.

After startup, check `/health` and `/ready` from the same network path used by the deployment probe. Then verify registration/login in a disposable account, restaurant search/menu, cart preview, and simulated order approval/tracking using only demo data. A successful liveness/readiness response is not proof of valid Groq credentials. Model availability and live inference require separate provider checks.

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
- Login, registration, and refresh use basic process-local IP throttling (20 login requests per 15 minutes, 10 registrations per hour, and 60 refresh requests per 15 minutes). This is not distributed protection and resets on process restart. No account-specific lockout is applied. Correct trusted-proxy configuration is required to avoid treating all users as one IP behind a reverse proxy.
- Groq credentials, model availability, actual live tool calls, and live costs are not confirmed by an offline build/test result.
- The current agent provides SSE progress events but waits for non-streaming Groq completions before emitting generated text.
