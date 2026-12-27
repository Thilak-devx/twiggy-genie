# Twiggy Genie

Twiggy Genie is a simulated commerce demo for the AccioJob India AI Open 2026. It demonstrates restaurant discovery, cart management, order approvals, and simulated order tracking. It does not connect to restaurants, accept payment, dispatch couriers, or fulfill real food orders. A React/Vite client, Fastify API, authenticated Model Context Protocol (MCP) server, and optional Groq-backed agent share the same user-scoped backend services.

## Features

- Account registration, login, access tokens, and an HTTP-only refresh cookie.
- Search across the included 120 restaurants and browse their 3,000 dishes.
- Per-user cart management with structured allergy and dietary checks.
- Natural-language chat with conversation persistence, SSE progress events, and MCP tool calls.
- Server-calculated order preview and totals, time-limited confirmation, explicit human approval, and a separate second approval above ₹2,000.
- Order tracking and cancellation through existing commerce capabilities.
- Eight MCP tools over Streamable HTTP at `/mcp`, authenticated with a user's bearer token.
- A 47-scenario evaluation corpus with actual HTTP routes and official MCP client operations in a disposable database.

The backend is the authority for ownership, cart contents, prices, safety restrictions, approval state, expiry, and order placement. The model cannot approve an order. Restaurant and dish descriptions are treated as untrusted display text.

## Requirements

- Node.js 20 or newer and npm.
- SQLite for local development, Vitest, and offline evaluation; a separate PostgreSQL schema/client is available for production builds.
- A Groq API key for live agent responses. HTTP, commerce, MCP, tests, and offline evaluation do not require live model calls. Deterministic mock-provider mode is available for local/demo workflows.

## Local setup

```powershell
npm ci
Copy-Item .env.example .env
```

Edit `.env`: replace the development JWT placeholder with a randomly generated secret and add an `AI_API_KEY` only if you intend to use live AI. Keep `.env` local; it is ignored by Git. Live production mode also requires an explicit reachable `MCP_SERVER_URL` ending in `/mcp`; do not put live secrets in frontend variables. `DATABASE_URL="file:./dev.db"` resolves to `prisma/dev.db` from `prisma/schema.prisma`.

Initialize a new local database and load the checked-in dataset:

```powershell
npm run prisma:generate:sqlite
$env:RUST_LOG = 'info'
npm run prisma:migrate:deploy:sqlite
npm run db:seed
```

The `RUST_LOG` setting works around a verified Prisma 5.22 Windows schema-engine issue described in [`docs/PRISMA_MIGRATION_VERIFICATION.md`](docs/PRISMA_MIGRATION_VERIFICATION.md). Do not use `prisma migrate reset` or `npm run db:reset` on a database containing data you need.

Start the backend and frontend in separate terminals:

```powershell
npm run dev
```

```powershell
npm run dev:frontend
```

Open `http://localhost:5173`. The Vite development server proxies `/api` and `/mcp` to `http://localhost:3000`.

## Environment variables

| Variable | Purpose | Default or requirement |
| --- | --- | --- |
| `DATABASE_PROVIDER` | Selects the Prisma runtime client | `sqlite` locally/tests; production requires `postgresql` |
| `DATABASE_URL` | Runtime Prisma connection URL | SQLite: `file:./dev.db`; PostgreSQL: pooled PostgreSQL URL |
| `DIRECT_URL` | Direct PostgreSQL migration URL | Required in PostgreSQL production; not used by SQLite |
| `VITE_API_BASE_URL` | Public frontend API endpoint | Same-origin `/api` locally; production build URL ends in `/api` |
| `VITE_MCP_URL` | Public frontend MCP endpoint | Same-origin `/mcp` locally; production build URL ends in `/mcp` |
| `VITE_DEV_BACKEND_URL` | Vite development proxy target | `http://localhost:3000` |
| `JWT_SECRET` | Signs access and refresh tokens and the cookie | Set a private random secret; production requires at least 32 non-placeholder characters |
| `NODE_ENV` | Runtime environment | `development`; use `production` in deployment |
| `PORT`, `HOST` | Backend listen address | `3000`, `0.0.0.0` |
| `CORS_ORIGIN` | Exact browser origin allowed by credentialed CORS | `http://localhost:5173`; required in production |
| `COOKIE_SAME_SITE` | Refresh-cookie cross-site policy | `lax` locally; production requires `none` and Secure |
| `AI_PROVIDER` | Agent provider | `groq` (the only implemented provider) |
| `AI_API_KEY` | Groq credential | Needed only for live agent requests; never commit or log it |
| `AI_MODEL` | Groq chat model ID | `openai/gpt-oss-120b`; the value is used by both agent calls |
| `MCP_SERVER_URL` | Agent's URL for the app's MCP endpoint | `http://localhost:3000/mcp` |
| `CONFIRMATION_EXPIRY_MINUTES` | Confirmation lifetime | `10` |
| `HIGH_TOTAL_THRESHOLD` | Separate second approval threshold | `2000` rupees; totals greater than this require it |
| `TRAVEL_SPEED_KMH`, `ETA_BUFFER_MINUTES` | ETA calculation inputs | `25`, `5` |
| `LIFECYCLE_INTERVAL_MS`, `LIFECYCLE_STAGES` | In-process order lifecycle simulator | `30000`; default stages in `.env.example` |

Production configuration is checked at app startup. Set `DATABASE_PROVIDER=postgresql`, `DATABASE_URL`, and `DIRECT_URL`; PostgreSQL never falls back to SQLite. The PostgreSQL client is generated separately under `node_modules/.prisma/client-postgres`. `npm run build:production` generates that client before TypeScript compilation. `npm test`, local development, and offline evaluation generate/use the SQLite client. The latest reported disposable PostgreSQL integration run passed 6/6; this is not a production-host or remote-database test. Set `CORS_ORIGIN` to exactly the deployed frontend origin. For a separate frontend service, set `VITE_API_BASE_URL` and `VITE_MCP_URL` at frontend build time to the backend's public `/api` and `/mcp` endpoints. Set `COOKIE_SAME_SITE=none`; production sends the refresh cookie as `HttpOnly; Secure; SameSite=None`. Browser API requests include credentials for registration, login, refresh, logout, MCP, and the authenticated API.

## API and MCP

HTTP route overview:

- Auth and profile: `/api/auth/register`, `/api/auth/login`, `/api/auth/refresh`, `/api/auth/me`, `/api/auth/profile`.
- Restaurant discovery and menus: `/api/restaurants` and `/api/restaurants/:id/menu`.
- Cart: `/api/cart` and `/api/cart/items`.
- Orders: `/api/orders/preview`, `/api/orders/:confirmationId/approve`, `/api/orders/place`, `/api/orders/:id`, and `/api/orders/:id/cancel`.
- Agent SSE and conversation history: `/api/agent/stream` and `/api/agent/conversations`.
- Liveness and database readiness: `/health` and `/ready`.
- MCP: `POST`, `GET`, and `DELETE /mcp` as supported by the official Streamable HTTP transport. Every request requires `Authorization: Bearer <access-token>`.

The MCP server exposes exactly these tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`. There is no MCP approval tool. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for request flow and tool details.

## Security behavior

- HTTP and MCP operations derive identity from a verified access token and apply ownership checks.
- Cart additions and order validation use trusted structured diet and allergen fields. Missing or malformed safety metadata is rejected. Dataset metadata does not include ingredient or cross-contamination evidence, so it cannot establish a medical guarantee.
- Preview totals, delivery address, and snapshots come from server-side records. Approval is a separate authenticated human HTTP action. Totals above ₹2,000 require distinct initial and high-value approvals.
- Placement validates the current cart against the unexpired approved snapshot and atomically consumes the confirmation while creating one order.
- Restaurant and dish descriptions are not sent to model prompts. Agent tools cannot approve orders or override backend restrictions.
- HTTP error responses are sanitized; tool failures do not intentionally return stack traces or credentials.

## Tests and evaluation

```powershell
npm test
npm run eval:test
npm run eval:offline
npm run build
npm run build:frontend
```

The offline evaluation runs actual backend routes and official MCP clients against a fresh disposable SQLite database, but model decisions are deterministic fixtures. It is not evidence of live AI performance. `npm run eval:live` makes real Groq inference requests and may incur account usage; run it only when that usage is expected. Current run artifacts are written under `evaluation/results/`. Metric definitions and limitations are in [`docs/PHASE6_EVALUATION.md`](docs/PHASE6_EVALUATION.md).

## Deployment and demo

- [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md): configuration, database setup, safe migrations, startup, health checks, and rollback.
- [`docs/DEMO_WALKTHROUGH.md`](docs/DEMO_WALKTHROUGH.md): an end-to-end demonstration script.
- [`docs/FINAL_INTEGRATION_READINESS.md`](docs/FINAL_INTEGRATION_READINESS.md): current audit findings and the latest verification evidence for this checkout.
- [`docs/PHASE5_SECURITY_AUDIT.md`](docs/PHASE5_SECURITY_AUDIT.md): adversarial coverage and known data limitations.
- [`docs/PRISMA_MIGRATION_VERIFICATION.md`](docs/PRISMA_MIGRATION_VERIFICATION.md): migration engine findings and safe baseline procedure for the existing local database.

SQLite remains the local/test provider. Production runtime selection for a separately generated PostgreSQL Prisma Client is implemented, with its own baseline migration tree. Provider-aware readiness and safe disposable integration checks are documented in [`docs/POSTGRES_INTEGRATION.md`](docs/POSTGRES_INTEGRATION.md); do not claim PostgreSQL runtime compatibility until that opt-in suite has actually passed. The app is a hackathon demo and must not be presented as a real food-ordering or fulfillment service. No remote database migration or deployment is performed by repository setup commands. See [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) for demo configuration and migration precautions.

## Project layout

```text
src/auth/       authentication and profiles
src/carts/      cart routes and safety validation
src/orders/     preview, approval, atomic placement, tracking, cancellation
src/restaurants/restaurant search and menus
src/mcp/        official MCP SDK Streamable HTTP transport and tools
src/agent/      Groq tool orchestration, SSE, and persisted conversations
src/frontend/   React/Vite user interface
prisma/         SQLite schema, committed migration, and deterministic seed
tests/          HTTP, service, MCP, security, agent, and evaluation tests
evaluation/     versioned scenarios and generated reports
docs/           architecture, phase evidence, security, migration, and deployment
```

## Current verification limits

Automated tests and builds are reproducible locally. Browser automation and live Groq results must be reported only when actually run; deterministic offline evaluation does not substitute for either. Deployment is not complete until an operator supplies production secrets, provisions persistent storage, runs migrations against a verified target, and verifies the deployed app.
