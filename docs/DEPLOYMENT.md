# Deployment preparation

This guide prepares a controlled hackathon demo deployment without selecting a hosting vendor or creating a billing obligation. Twiggy Genie simulates commerce and order lifecycle only: it does not integrate with restaurants, process payments, dispatch couriers, or fulfill food orders. No production deployment or existing-database migration is performed by these steps.

## Production prerequisites

- Node.js 20+ and an environment that can run the compiled Fastify application.
- A single application instance. Local development and tests use SQLite; the production profile selects a separately generated PostgreSQL Prisma Client.
- HTTPS frontend and backend services. For separate origins, configure the frontend's public backend endpoints and set backend CORS to the exact frontend origin.
- A long random `JWT_SECRET` (at least 32 characters) stored in the deployment secret manager.
- `DATABASE_PROVIDER=postgresql`, `DATABASE_URL` set to the Prisma Postgres pooled runtime URL, and `DIRECT_URL` set to its direct migration URL. Production startup rejects SQLite or missing/invalid PostgreSQL configuration.
- `CORS_ORIGIN` set to exactly the frontend origin, without a path or trailing slash.
- `COOKIE_SAME_SITE=none` for separate frontend/backend origins. Production refresh cookies use `Secure`, `HttpOnly`, and `SameSite=None`, which requires HTTPS.
- Frontend build-time `VITE_API_BASE_URL=https://<backend-host>/api` and `VITE_MCP_URL=https://<backend-host>/mcp`. These public endpoint URLs are embedded in the static assets and are not secrets.
- For live agent mode, `AI_PROVIDER=groq`, a non-empty `AI_API_KEY`, and `MCP_SERVER_URL` are required at startup. `AI_MODEL` may use the built-in default or name a model enabled for the account. `MCP_SERVER_URL` must be an HTTP(S) URL for this application's exact `/mcp` path and reachable by the backend agent. Keep it on a private/internal address when possible. Mock mode is suitable for deterministic offline/demo operation and makes no provider requests.
- Optional `TRUST_PROXY` as comma-separated trusted IP/CIDR entries when the app is behind a reverse proxy. Configure it only if the proxy removes untrusted forwarded-address headers and writes its own. Do not use a broad trust setting for directly reachable app servers.

The entry point loads `.env` for local use. In a deployment, inject the variables through the platform environment/secret facility. Never put real values in `.env.example`, source control, command output, or support logs.

## Database and safe migration procedure

For a genuinely new PostgreSQL demo database target:

1. Keep `prisma/schema.prisma` and `prisma/migrations/` as the SQLite development/test schema and history. PostgreSQL uses `prisma/postgres/schema.prisma` and its own migration directory.
2. Use a new empty PostgreSQL database for the demo. Do not copy SQLite migration records or point the SQLite migration commands at PostgreSQL.
3. The latest reported disposable local PostgreSQL integration run passed 6/6. Keep running that suite against a disposable database when changing provider-sensitive code; it is not evidence about a remote deployment database.
4. Before a later authorized deployment, set runtime `DATABASE_URL` to the pooled URL and `DIRECT_URL` to the direct migration URL. Run the PostgreSQL migration status/deploy scripts only against the reviewed target. Render Free has no pre-deploy command, so migrations must be run as a separate controlled operator/CI step, not hidden in build/start.

```powershell
npm ci
npm run build:production
npm run prisma:migrate:status:postgres
npm run prisma:migrate:deploy:postgres
```

The separate PostgreSQL migration commands use `prisma/postgres/schema.prisma`. The documented Windows `RUST_LOG=info` workaround applies to the existing SQLite migration verification procedure, not as evidence that a PostgreSQL migration was tested.

5. Seed only a new, empty demo database if it needs the included restaurant and dish catalogue. The current seed script deletes commerce/catalogue rows and is not safe to run against populated data. Its PostgreSQL use requires a PostgreSQL-generated client and must be verified separately:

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

`npm run build:production` generates the separate PostgreSQL client and compiles the backend; `npm start` runs `dist/index.js` and binds to `HOST`/`PORT` (defaults `0.0.0.0:3000`). Configure `DATABASE_PROVIDER=postgresql`, `DATABASE_URL`, `DIRECT_URL`, and an `MCP_SERVER_URL` reachable by the backend. Build the separate frontend with `VITE_API_BASE_URL` and `VITE_MCP_URL` set to the backend's public endpoints, then set backend `CORS_ORIGIN` to the exact frontend origin and `COOKIE_SAME_SITE=none`. Local development keeps relative paths and the Vite proxy; `VITE_DEV_BACKEND_URL` can change its target. Do not expose tokens or API keys in frontend build variables. PostgreSQL persists data independently of the web-service filesystem, but the in-process order simulator still requires a single app instance and pauses across process sleep/restart.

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
