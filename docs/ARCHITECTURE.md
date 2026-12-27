# Twiggy Genie architecture

## Runtime shape

```mermaid
flowchart LR
  Browser[React and Vite browser]
  API[Fastify application]
  Agent[Groq agent service]
  MCP[Official MCP SDK Streamable HTTP at /mcp]
  Commerce[Commerce and auth services]
  DB[(Prisma SQLite or PostgreSQL database)]
  Groq[Groq chat completions API]

  Browser -->|HTTP and SSE /api| API
  Browser -->|Bearer JSON-RPC /mcp| MCP
  API --> Agent
  Agent -->|tool calls with caller bearer token| MCP
  Agent -->|chat and tool selection| Groq
  MCP --> Commerce
  API --> Commerce
  Commerce --> DB
  API --> DB
```

The Fastify app is the authority for authentication, ownership, validation, totals, approval state, and writes. The agent proposes tool calls; tool handlers call the same backend services used by HTTP routes. Agent-requested actions cannot approve an order. Restaurant and dish descriptions are returned as display strings to clients and removed from model input.

## HTTP, frontend, and startup

The Vite client defaults to same-origin relative paths (`/api`, `/mcp`). In development, `VITE_DEV_BACKEND_URL` selects the Fastify target for both Vite proxies. For separate production services, set the frontend build-time `VITE_API_BASE_URL` and `VITE_MCP_URL` to the backend's exact public `/api` and `/mcp` endpoints. Browser requests include credentials. Fastify permits the exact frontend origin from `CORS_ORIGIN` and enables credentialed CORS; production refresh cookies use `HttpOnly`, `Secure`, and `SameSite=None`.

`src/index.ts` loads `.env` before importing the app, starts Fastify, and closes it on `SIGINT` or `SIGTERM`. Closing the app stops the in-process lifecycle simulator and waits for an active cycle to finish. Cycles do not overlap. `/health` is process liveness; `/ready` reads required scalar fields from each application model so missing tables or columns return HTTP 503. It does not call the AI provider or expose database errors.

## Data and database

Local development, Vitest, and offline evaluation use `prisma/schema.prisma` and the existing SQLite migration history. `DATABASE_PROVIDER=sqlite` selects the normal `@prisma/client`. The separate `prisma/postgres/schema.prisma` mirrors all ten current models and writes a PostgreSQL client to `node_modules/.prisma/client-postgres`; `DATABASE_PROVIDER=postgresql` selects that generated client. Production requires PostgreSQL `DATABASE_URL` and `DIRECT_URL`; it does not fall back to SQLite. The PostgreSQL baseline and migration lock are separate from the SQLite history. Serialized allergen, cart snapshot, and tool-call fields remain strings in both providers.

The latest reported disposable PostgreSQL integration run passed 6/6. `/ready` uses SQLite `PRAGMA` metadata for SQLite and PostgreSQL `information_schema` metadata for PostgreSQL. This local integration evidence does not cover the remote deployment database or hosting environment. The lifecycle simulator is process-local; even with PostgreSQL, run one application instance unless a distributed scheduler is added. SQLite data and migration history are not automatically copied to PostgreSQL.

The repository's existing `prisma/dev.db` has no Prisma migration history and differs from the committed baseline. It must not receive `migrate deploy` until it is backed up, reconciled, and baselined using the procedure in [`PRISMA_MIGRATION_VERIFICATION.md`](PRISMA_MIGRATION_VERIFICATION.md). That procedure was tested on disposable databases/copies only.

## Commerce and approval flow

1. A user authenticates. Every HTTP route and MCP request derives user identity from the bearer token.
2. Search and menu reads expose existing dataset fields. Cart operations check dish restaurant, restaurant availability, profile diet, and structured allergen metadata.
3. Preview revalidates the actual cart, calculates price and ETA on the backend, resolves the profile delivery address, records a server-owned snapshot, and creates an expiring `PENDING` confirmation.
4. An authenticated human approves through `POST /api/orders/:confirmationId/approve`. The first approval records `APPROVED`; an amount greater than ₹2,000 also requires a separate `HIGH_VALUE` approval. The model and MCP tool list cannot perform either action.
5. Placement checks ownership, expiry, current cart items and quantities, current dish prices, restaurant, address, total, and approval state. A database transaction conditionally consumes the confirmation as `USED`, creates one order, and marks the cart ordered. A failed transaction rolls the state back.
6. Existing order tracking and cancellation routes enforce ownership and valid lifecycle transitions.

There is no delivery fee, tax, or service-fee field in the current product model. The total is the sum of server-priced dish line totals. Add any later fee to the preview, snapshot comparison, and placement calculation together.

## MCP tools

The official `@modelcontextprotocol/sdk` Streamable HTTP transport is mounted at the exact `/mcp` path. It handles protocol initialization, JSON-RPC, transport sessions, and cleanup. Bearer authentication is checked for every relevant HTTP method. The official MCP client is used in integration and evaluation tests.

| Tool | Inputs | Authority |
| --- | --- | --- |
| `search_restaurants` | Optional city, cuisine, price band, open status, limit, offset | Read-only dataset search |
| `get_menu` | Restaurant ID | Read-only menu retrieval |
| `add_to_cart` | Dish ID, optional quantity | Adds only after backend policy checks |
| `view_cart` | Empty object | User's own active cart |
| `preview_order` | Optional budget | Creates a server-derived pending confirmation |
| `place_order` | Confirmation ID | Places only an owned, approved, current, unexpired order |
| `track_order` | Order ID | Reads only the caller's order |
| `cancel_order` | Order ID | Cancels only the caller's order in an allowed state |

There is no approval tool, no model-provided total, and no model-provided high-value approval flag. See the MCP implementation and `tests/mcp.integration.test.ts` for the actual schemas and protocol evidence.

## Agent and conversation persistence

The agent requests Groq chat completions using `AI_MODEL` (default `openai/gpt-oss-120b`) and the eight MCP tool definitions. It connects to this application using `MCP_SERVER_URL` and forwards the authenticated user's token. Production live mode validates a non-empty `AI_API_KEY` and an HTTP(S) `MCP_SERVER_URL` ending in `/mcp` at startup. Mock mode does not need live provider credentials; offline tests continue to use deterministic completions.

The browser's `/api/agent/stream` route emits SSE events for thinking, tools, results, responses, and errors. The current Groq calls use non-streaming completion requests; the route streams progress and completed response events but does not display provider token deltas as they arrive. User turns and completed assistant/tool results are stored in the database. A disconnect aborts the active operation and skips persistence of an incomplete assistant turn.

Conversation access is scoped by authenticated user. Tool-call IDs are preserved across turn persistence and reconstruction. Restaurant/dish description fields are removed from tool results before sending model messages. Backend guardrails remain authoritative if the model ignores its instructions.

## Security boundaries and known limits

- Production startup requires a non-placeholder JWT secret of at least 32 characters, a database URL, and one exact CORS origin.
- Access and refresh tokens are signed with the same JWT secret. The refresh token is stateless, retained for seven days, and is not rotated or revocable server-side in the current implementation.
- Public login, registration, and refresh requests have process-local IP-based fixed-window limits in production. There is no per-account lockout. Set `TRUST_PROXY` only to the exact trusted proxy IP/CIDR entries when the app is behind a reverse proxy that overwrites forwarded-address headers; otherwise all clients may share the proxy's observed IP. The limiter is in-memory and resets on restart, so it is basic demo protection, not a distributed abuse-control service.
- The dataset provides structured allergen tags, but those tags may be incomplete and there are no ingredient or cross-contamination records. Empty tags are not proof of medical safety.
- The application uses one SQLite database and an in-process order lifecycle simulator. Horizontal scaling and ephemeral filesystems are not supported by this configuration.
- A health response proves process liveness; readiness checks the required database schema but does not validate Groq credentials or provider model availability.
- Offline evaluation uses deterministic model fixtures. It does not measure live model quality, provider latency, or provider cost.
