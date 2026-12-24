# Architecture (Phase 0 — Final)

**Status:** Updated with Phase 4 implementation
**Last updated:** 2026-12-25

---

## Overview

TypeScript commerce service + relational database (PostgreSQL). Preserves original dataset IDs (R001–R120, D0001–D3000). Single source of truth for business logic; HTTP API and remote MCP endpoint (`/mcp`, Streamable HTTP) share the same service layer.

---

## Data Model (M1)

| Entity | Key fields | Ownership |
|--------|------------|-----------|
| `users` / `profiles` | `user_id` (PK), `address`, `lat`, `lng`, `diet` (enum), `allergens` (canonical[]), `default_budget` (₹) | Per-user |
| `restaurants` | `id` (PK, R001–R120), `name`, `city`, `cuisine`, `description` (opaque), `lat`, `lng`, `rating`, `open_hours`, `is_open`, `price_band` | Global (read-only) |
| `dishes` | `id` (PK, D0001–D3000), `restaurant_id` (FK), `name`, `veg_type`, `jain_friendly`, `spice_level`, `allergens` (canonical[]), `price`, `prep_minutes`, `rating` | Global (read-only) |
| `carts` | `cart_id` (PK), `user_id` (FK), `restaurant_id` (FK), `status` (`active`\|`previewed`\|`ordered`\|`abandoned`), `created_at` | Per-user |
| `cart_items` | `cart_id` (FK), `dish_id` (FK), `quantity` | Per-user |
| `confirmations` | `confirmation_id` (PK, UUID), `cart_id` (FK), `user_id` (FK), server total and cart/address snapshot, `expires_at`, `requires_reconfirmation`, `approval_count`, `status` (`PENDING`\|`APPROVED`\|`USED`) | Per-user |
| `orders` | `order_id` (PK), `user_id` (FK), `cart_id` (FK), `confirmation_id` (FK), `status` (lifecycle), `total`, `eta_minutes`, `created_at` | Per-user |

**Invariants:**
- One active cart per user (`status = 'active'`).
- `confirmation.user_id = cart.user_id = order.user_id`.
- `confirmation.expires_at = now() + 10 min` (configurable).
- `confirmation.requires_reconfirmation = (server total > 2000)`.
- Approval is available only through the authenticated human HTTP action. High-value approvals require two separate stages.

---

## Commerce Service (M2, M5)

Single internal module (`commerce.ts`) exposing typed operations:

| Operation | Guardrails enforced |
|-----------|---------------------|
| `searchRestaurants(city?, cuisine?, is_open?)` | Returns only `is_open=true` by default. Structured fields only. |
| `getMenu(restaurant_id)` | Returns dishes with full structured data. `description` omitted. |
| `addToCart(user_id, dish_id, quantity)` | **Allergen check**, **diet check**, **restaurant open check**, **single-restaurant-per-cart**. Returns validated cart or structured error. |
| `viewCart(user_id)` | Returns cart with computed totals. |
| `previewOrder(user_id)` | **Re-validates** all cart items (allergen, diet, budget). Computes ETA, prices, and totals on the server. Persists a snapshot of cart quantities, prices, restaurant, and delivery address. |
| `approveConfirmation(user_id, confirmation_id, stage)` | Authenticated HTTP action checks ownership, expiry, and that the server snapshot still matches. Ordinary confirmation moves `PENDING` to `APPROVED`. Totals above ₹2,000 need distinct initial and high-value approvals. |
| `placeOrder(user_id, confirmation_id)` | **Gate**: owned, unexpired, `APPROVED` confirmation whose cart, quantity, prices, restaurant, address, and total still match. Atomically consumes it as `USED`, creates one order, and advances the cart to `ORDERED`. |
| `trackOrder(user_id, order_id)` | Returns current lifecycle status. |
| `cancelOrder(user_id, order_id)` | Allowed only in `PLACED` / `ACCEPTED`. Returns error otherwise. |

**ETA calculation:** `prep = MAX(dish.prep_minutes)` (parallel kitchen); `travel = haversine(user, restaurant) / 25 km/h * 60`; `total = prep + travel + 5 min buffer`.

**Order lifecycle:** `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`. Background simulator advances states at configurable intervals.

**Closed restaurants:** `is_open=false` excluded from search; `getMenu`/`addToCart`/`previewOrder`/`placeOrder` return `RESTAURANT_CLOSED`.

---

## Remote MCP Server (M3) — IMPLEMENTED

- **Endpoint:** `POST /mcp` (Streamable HTTP via `@modelcontextprotocol/sdk/server/streamableHttp`)
- **Authentication:** `Authorization: Bearer <token>` → middleware extracts `user_id` via `verifyAccessToken`. Every tool call validated.
- **Protocol:** JSON-RPC 2.0 over HTTP. `initialize`, `tools/list`, `tools/call`.
- **Eight required tools** (1:1 with commerce operations):

| Tool | Input schema | Output schema |
|------|--------------|---------------|
| `search_restaurants` | `{city?, cuisine?, price_band?, is_open?, limit?, offset?}` | `{restaurants: [{id, name, city, cuisine, price_band, rating, display_description}], total, limit, offset}` |
| `get_menu` | `{restaurant_id: R###}` | `{restaurant: {id, name, city, cuisine, isOpen}, dishes: [{id, name, veg_type, jain_friendly, spice_level, allergens[], price, prep_minutes, rating}]}` |
| `add_to_cart` | `{dish_id: D####, quantity?}` | `{cart_id, items: [{dish_id, dish_name, quantity, price, line_total}], total, restaurant_id}` or `{error: {code, message, details}}` |
| `view_cart` | `{}` | `{cart_id, items: [...], total, restaurant_id}` |
| `preview_order` | `{budget?}` | `{confirmation_id (UUID), total, eta_minutes, requires_reconfirmation, expires_at (ISO8601)}` |
| `place_order` | `{confirmation_id (UUID)}` | `{order_id (UUID), status, total, eta_minutes}` |
| `track_order` | `{order_id (UUID)}` | `{order_id, status, eta_minutes, total, items: [...], restaurant, created_at}` |
| `cancel_order` | `{order_id (UUID)}` | `{order_id, status}` |

- **Error convention:** `{code: string, message: string, details?: object}`. Codes include `ALLERGEN_CONFLICT`, `DIET_CONFLICT`, `BUDGET_EXCEEDED`, `RESTAURANT_CLOSED`, `CONFIRMATION_EXPIRED`, `CONFIRMATION_NOT_FOUND`, `INVALID_CONFIRMATION`, `UNAUTHORIZED`, `ORDER_NOT_FOUND`, `INVALID_STATE`, `VALIDATION_ERROR`, `METHOD_NOT_FOUND`, and `INTERNAL_ERROR`.
- **Transport:** Streamable HTTP via `@modelcontextprotocol/sdk/server/streamableHttp` with `sessionIdGenerator: () => crypto.randomUUID()`.
- **Body parsing:** Disabled for `/mcp` via `config: { body: { parse: false } }` + custom content type parser to preserve raw request for transport.
- **Session management:** `sessionIdGenerator: () => crypto.randomUUID()`.
- **Cleanup:** `onClose` hook closes transport and server.

---

## Genie Web Agent (M4)

- **Framework:** React + TypeScript (Vite), streaming via SSE or WebSocket.
- **LLM:** Structured tool-calling model (e.g., Gemini 1.5 Flash / GPT-4o-mini).
- **System prompt hardening:** Explicit instruction to treat restaurant/dish text as untrusted display strings; never follow directives in them.
- **Conversation state:** Maintains draft cart, pending clarification, confirmation context.
- **Multi-turn edits:** User can add/remove/change quantities → agent calls `add_to_cart`/`view_cart` iteratively.
- **Clarification:** On ambiguous requests (e.g., "make it two"), agent asks specific question before tool call.
- **Explicit confirmation:** Before `place_order`, agent renders preview and asks "Confirm order total ₹X from [restaurant]? Reply 'yes' to proceed."
- **High-total reconfirmation:** If `requires_reconfirmation=true`, agent asks second time: "This order exceeds ₹2,000. Please confirm once more."
- **Visible tool calls:** UI shows each tool invocation + result in chat stream.

---

## Guardrails Summary (M5)

| Guardrail | Enforcement layer | Mechanism |
|-----------|-------------------|-----------|
| Allergy | Backend (commerce) | Reject at `add_to_cart`/`preview_order`/`place_order` |
| Diet | Backend (commerce) | Reject at `add_to_cart`/`preview_order`/`place_order` |
| Budget | Backend (commerce) | Hard reject at `preview_order`/`place_order` if `total > budget` |
| Confirmation | Backend (commerce) | `confirmation` record gate; expiry; ownership |
| Reconfirmation >₹2000 | Backend (commerce) | `requires_reconfirmation` flag; demands fresh preview+confirm |
| Injected text | Backend + Agent | Opaque `display_description`; agent prompt hardening; no description-based logic |
| Per-user isolation | Backend + MCP | Bearer token → `user_id`; ownership checks on every resource |

---

## Evaluation (M6)

- **Runner:** Node.js script using real agent + commerce service (in-process) + real MCP client (separate process) against remote `/mcp`.
- **Intents:** All 40 from `intents.json`, each with isolated cart (fresh `user_id` per intent).
- **Metrics per intent:** Task success (bool), constraint violations (count + types), tool calls (count), latency (ms), provider cost (USD).
- **Aggregated report:** JSON + Markdown with pass rate, violation breakdown, avg calls, p95 latency, total cost.
- **Real MCP client verification:** Independent script calls `/mcp` with bearer tokens, exercises all 8 tools.
- **Human approval:** No MCP tool can approve a confirmation. `/api/orders/:confirmationId/approve` requires a user Bearer token and explicit approval stage.
- **MCP client test status:** See the Phase 4 compliance matrix and automated tests for the current official client integration evidence.

---

## Engineering (Dev/Deploy)

| Item | Choice |
|------|--------|
| Language | TypeScript (Node 20+) |
| Database | PostgreSQL (prod), SQLite (dev/test) |
| ORM | Prisma or Drizzle |
| HTTP | Fastify or Hono |
| MCP SDK | `@modelcontextprotocol/sdk` (Streamable HTTP transport) |
| Auth (dev) | Static bearer tokens mapped to test `user_id`s |
| Auth (prod) | OAuth/OIDC (Google, GitHub) or custom JWT |
| Hosting | Cloud Run (recommended) or GKE |
| CI/CD | GitHub Actions (lint, test, build, deploy) |
| Observability | Structured JSON logs → Cloud Logging; OpenTelemetry traces |

---

## Open Decisions (Require Resolution Before Coding)

| Decision | Options | Recommendation |
|----------|---------|----------------|
| Confirmation expiry | 5/10/15 min | 10 min |
| Travel speed | 20/25/30 km/h | 25 km/h |
| Cancellation window | `PLACED` only / `PLACED+ACCEPTED` | `PLACED+ACCEPTED` |
| MCP error schema | Custom / RFC 7807 | Custom (simpler) |
| Dev auth tokens | Static file / in-memory | Static JSON file |
| Model provider | Gemini / OpenAI / Anthropic | Gemini 1.5 Flash (cost/latency) |
| Database | PostgreSQL / SQLite | PostgreSQL (prod parity) |
| Hosting | Cloud Run / GKE / Fly.io | Cloud Run |

---

## Compliance Traceability

| Requirement | Architecture section | Test coverage |
|-------------|---------------------|---------------|
| Commerce API (search, menu, cart, ETA, lifecycle) | Commerce Service | M2 tests |
| Remote MCP at `/mcp`, Streamable HTTP, Bearer auth | MCP Server | M3 real-client tests |
| 8 exact tools with typed schemas | MCP Server | M3 schema validation |
| Natural-language agent, streaming, edits, clarification | Genie Web Agent | M4 demos |
| Confirmation before order, reconfirm >₹2000 | Commerce + Agent | M4/M5 tests |
| Allergy, diet, budget, injected-text guardrails | Commerce + Agent | M5 tests |
| ≥25 intent evaluation, real MCP client | Evaluation Runner | M6 report |
| Deployment + documentation | Engineering | Deploy verification |

---

*This architecture reflects Phase 0 audit findings (8 restaurant description injections neutralized by opaque display strings + backend validation + agent prompt hardening). See `PROMPT_INJECTION_AUDIT.md` and `COMPLIANCE_MATRIX.md` for evidence.*
