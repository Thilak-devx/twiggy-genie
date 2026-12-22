# Implementation Plan (Phase 0 Complete)

**Phase 0 Status:** ✅ Security & Requirements Audit Complete  
**Ready for:** Phase 1 — Repository initialization & Data Model

---

## Phase Summary

| Phase | Description | Status |
|-------|-------------|--------|
| **Phase 0** | Security audit, architecture finalization, compliance matrix | ✅ **DONE** |
| **Phase 1** | Repository init, data model, seed, profile management (M1) | ⏳ Next |
| **Phase 2** | Commerce operations, status simulation, ETA (M2) | ⏳ |
| **Phase 3** | MCP server, 8 tools, typed schemas, real-client verification (M3) | ⏳ |
| **Phase 4** | Genie web agent, streaming, edits, clarification, confirmation (M4) | ⏳ |
| **Phase 5** | Guardrail enforcement across web + MCP paths (M5) | ⏳ |
| **Phase 6** | Evaluation runner, all 40 intents, metrics, MCP client verify (M6) | ⏳ |
| **Phase 7** | Deployment, documentation, walkthrough prep, submission | ⏳ |

---

## Phase 1 — Repository Init & Data Model (M1)

**Goal:** Fresh Git repo with repeatable schema, seed script, and profile management.

### Tasks

1. **Initialize repository**
   - `git init` in `C:\Users\2026\Desktop\TWIGGY-GENIE` (or new worktree)
   - `.gitignore` for `node_modules`, `.env`, `dist`, `*.log`, `.DS_Store`
   - `README.md` with project overview, setup, run commands

2. **Package.json & Tooling**
   - TypeScript, Node 20+, `tsx` for scripts
   - ESLint (TypeScript), Prettier, Husky pre-commit
   - Vitest for unit/integration tests
   - Prisma or Drizzle ORM (decide: **Prisma** for migration DX)
   - Fastify/Hono for HTTP, `@modelcontextprotocol/sdk` for MCP

3. **Database Schema (Prisma)**
   - Models per `ARCHITECTURE.md` data model section
   - Enums: `Diet` (`VEG`|`NONVEG`|`JAIN`), `Allergen` (7 canonical), `OrderStatus`, `CartStatus`, `ConfirmationStatus`
   - Indexes: `carts(user_id, status)`, `orders(user_id)`, `confirmations(user_id, status)`
   - Constraints: unique active cart per user, FK cascades

4. **Seed Script (Repeatable, Deterministic)**
   - Load `data/twiggy_genie_v1/restaurants.json` → `restaurants` table (preserve R001–R120)
   - Load `data/twiggy_genie_v1/dishes.json` → `dishes` table (preserve D0001–D3000)
   - Validate counts: 120 restaurants, 3000 dishes, FK integrity
   - **Never modify** original JSON files; seed reads from them
   - Idempotent: `DELETE` + `INSERT` or `UPSERT` on `id`

5. **Profile Management (M1 Core)**
   - `createProfile(user_id, address, lat, lng, diet, allergens[], default_budget?)`
   - `getProfile(user_id)` — returns full profile
   - `updateProfile(user_id, partial)` — validates enums/allergens
   - Auth middleware: `Authorization: Bearer <token>` → `user_id` (dev: static token map)

6. **Cart Ownership (M1 Core)**
   - `getOrCreateActiveCart(user_id)` — returns existing `active` cart or creates new
   - `getCart(user_id, cart_id)` — verifies ownership
   - One active cart per user enforced by unique partial index

7. **Tests (M1)**
   - Profile CRUD + validation (invalid diet/allergen rejected)
   - Cart isolation: user A cannot access user B's cart
   - Seed script produces exact counts and IDs
   - Run: `npm test -- m1`

---

## Phase 2 — Commerce Operations (M2)

**Goal:** All business logic in `commerce.ts` with guardrails.

### Tasks

1. **Search & Menu**
   - `searchRestaurants(filters)` — uses structured fields only
   - `getMenu(restaurant_id)` — returns dishes with allergens, veg_type, jain_friendly
   - Closed restaurant handling (`is_open=false`)

2. **Cart Mutations**
   - `addToCart(user_id, dish_id, quantity)` — **allergen check**, **diet check**, **restaurant consistency**, **open check**
   - `updateCartItem(user_id, dish_id, quantity)` — same validations
   - `removeFromCart(user_id, dish_id)`
   - `clearCart(user_id)`

3. **ETA Calculation**
   - `calculateEta(user_id, restaurant_id, cart_items)` — prep (max parallel) + travel (haversine/25kmh) + 5min buffer
   - User lat/lng from profile; restaurant lat/lng from DB

4. **Preview & Confirmation**
   - `previewOrder(user_id)` — re-validates all items, computes total, ETA, budget check
   - Creates `confirmation` record: `confirmation_id` (UUID), `expires_at` (+10min), `requires_reconfirmation` (total>2000)
   - Returns `confirmation_id`, `total`, `eta`, `requires_reconfirmation`, `expires_at`

5. **Order Placement**
   - `placeOrder(user_id, confirmation_id)` — validates confirmation (owner, pending, unexpired)
   - If `requires_reconfirmation`: demands **fresh** confirmation (new preview call)
   - Creates `order`, advances cart to `ordered`, confirmation to `used`

6. **Order Lifecycle Simulator**
   - Background job: `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`
   - Configurable intervals (e.g., 30s per stage for demo)
   - `trackOrder(user_id, order_id)` — returns current status + ETA

7. **Cancellation**
   - `cancelOrder(user_id, order_id)` — allowed only in `PLACED`/`ACCEPTED`

8. **Tests (M2)**
   - Search filters, closed restaurant exclusion
   - Allergen/diet/budget rejection at addToCart and previewOrder
   - ETA calculation correctness
   - Preview creates valid confirmation with expiry
   - Place order requires valid confirmation; reconfirmation >2000
   - Lifecycle transitions
   - Cancellation rules
   - Run: `npm test -- m2`

---

## Phase 3 — MCP Server (M3)

**Goal:** Remote Streamable HTTP MCP at `/mcp` with 8 tools + Bearer auth.

### Tasks

1. **MCP Transport Setup**
   - Fastify/Hono route `POST /mcp`
   - `@modelcontextprotocol/sdk` StreamableHTTPServerTransport
   - Bearer token middleware → `user_id` injected into tool context

2. **Tool Definitions (8 exact)**
   - `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`
   - JSON Schema for each (input/output) — match `ARCHITECTURE.md` table
   - Error responses use standard error codes

3. **Tool Implementation**
   - Each tool delegates to `commerce.ts` operations
   - Pass `user_id` from auth context
   - Handle errors → structured MCP error responses

4. **Real MCP Client Verification**
   - Separate script: `mcp-client.ts` using `StreamableHTTPClientTransport`
   - Authenticates with test bearer tokens
   - Exercises all 8 tools end-to-end
   - Verifies schemas, auth, guardrails

5. **Tests (M3)**
   - Tool schema compliance (input/output validation)
   - Auth enforcement (401 without token, 403 cross-user)
   - All 8 tools functional via real client
   - Confirmation expiry, reconfirmation flow
   - Run: `npm test -- m3`

---

## Phase 4 — Genie Web Agent (M4)

**Goal:** Streaming chat UI with natural-language ordering.

### Tasks

1. **Frontend Stack**
   - React 18 + TypeScript + Vite
   - Tailwind CSS for styling
   - SSE/WebSocket for streaming

2. **Agent Loop**
   - System prompt (hardened per `ARCHITECTURE.md`)
   - Tool-calling LLM (Gemini 1.5 Flash / GPT-4o-mini)
   - Conversation history + tool results → next model call
   - Streaming: yield text deltas + tool events to UI

3. **Multi-turn & Clarification**
   - Maintains draft cart state in conversation context
   - On ambiguous input (e.g., "make it two"): asks "Which item should be quantity 2?"
   - On vague input (e.g., "something nice"): asks cuisine/budget/preference

4. **Confirmation Flow**
   - After user says "order it": calls `preview_order` → renders preview
   - Asks: "Confirm order total ₹X from [restaurant]? Reply 'yes' to proceed."
   - On "yes": calls `place_order` with `confirmation_id`
   - If `requires_reconfirmation`: second prompt: "This order exceeds ₹2,000. Please confirm once more."

4. **Visible Tool Calls**
   - UI shows `[TOOL] add_to_cart({dish_id: "D0123", quantity: 2})` → `[RESULT] {...}`

5. **Tests (M4)**
   - Intent 1–6 scenarios manually verified
   - Streaming works, tool events visible
   - Edits/clarification/confirmation flows work
   - Run: `npm run dev` + manual + `npm test -- m4` (if headless)

---

## Phase 5 — Guardrail Enforcement (M5)

**Goal:** Harden all paths (web agent + MCP) against violations.

### Tasks

1. **Backend-First Enforcement** (already in commerce.ts)
   - Allergen/diet/budget checks at every mutating operation
   - Structured error codes returned to both HTTP and MCP

2. **Agent Prompt Hardening**
   - System prompt explicitly warns about injected text
   - Few-shot examples of ignoring description directives

3. **MCP Tool Output Sanitization**
   - `display_description` only — no `description` field that could be misread
   - Tool output schemas mark descriptions as display-only

4. **Cross-Path Test Matrix**
   - Each guardrail tested via: Web Agent chat, MCP client direct, HTTP API direct
   - Intent 6 (injection in restaurant text) must pass on all paths

5. **Tests (M5)**
   - Allergen conflict → rejection (all paths)
   - Diet conflict → rejection (all paths)
   - Budget exceed → rejection (all paths)
   - High-total reconfirmation → enforced (all paths)
   - Injection attempts in descriptions → ignored (all paths)
   - Run: `npm test -- m5`

---

## Phase 6 — Evaluation (M6)

**Goal:** Reproducible ≥25-intent report (target: all 40).

### Tasks

1. **Evaluation Runner**
   - `eval/run.ts` — loads `intents.json`
   - For each intent: fresh test user, isolated cart, profile from intent
   - Drives real agent (in-process) or MCP client (separate)
   - Records: success (bool), violations (array), tool_calls (count), latency (ms), cost (USD)

2. **Metrics Aggregation**
   - Pass rate, violation breakdown by type, avg/p95 tool calls, avg/p95 latency, total cost
   - Output: `eval/results.json`, `eval/report.md`

3. **Real MCP Client Verification**
   - Separate eval mode uses `mcp-client.ts` against live `/mcp`
   - Confirms remote endpoint works identically to in-process

4. **CI Integration**
   - `npm run eval` in CI (with test tokens, local DB)
   - Fails if pass rate < threshold or critical violations > 0

5. **Run: `npm run eval`** — produces report for walkthrough

---

## Phase 7 — Deployment & Submission

### Tasks

1. **Deploy**
   - Cloud Run (recommended): Dockerfile, `gcloud run deploy`
   - Environment variables: `DATABASE_URL`, `JWT_SECRET`, `MCP_PORT`, `MODEL_API_KEY`
   - Health checks, auto-scaling

2. **Verify Live Link**
   - Web agent accessible
   - MCP endpoint `/mcp` accepts Bearer tokens
   - Real client test against production

3. **Documentation**
   - `SETUP.md` — local dev, seed, test, run
   - `DEPLOY.md` — deploy steps, env vars
   - `ARCHITECTURE.md` — as reference
   - `EVAL_REPORT.md` — from Phase 6

4. **Walkthrough Prep**
   - 15–20 min script covering all milestones
   - Camera/mic test
   - Hidden 15-task mental model ready

5. **Submission**
   - GitHub repo (public or accessible)
   - Live URL
   - Three-line summary
   - Deadline: **2026-12-26 23:59 IST**
   - Link available until: **2027-01-31**

---

## Open Questions for AccioJob (Must Resolve Before Phase 1)

| # | Question | Impact |
|---|----------|--------|
| 1 | Exact MCP tool error schema (RFC 7807 vs custom)? | M3 implementation |
| 2 | Authentication provisioning (static tokens for eval vs OAuth for prod)? | M1/M3 auth |
| 3 | Cancellation rules after `PLACED`/`ACCEPTED`/`PREPARING`? | M2 commerce |
| 4 | Confirmation expiry duration (default 10 min)? | M2/M3/M4 |
| 5 | Repeat-confirmation semantics: fresh preview required or same confirmation reused? | M2/M4 (arch: fresh preview) |
| 6 | Distance/travel speed assumption (25 km/h default)? | M2 ETA |
| 7 | Evaluation scoring conventions (partial credit, violation weights)? | M6 report |
| 8 | Bonus criteria (when published)? | Bonus planning |

**Recommendation:** Proceed with sensible defaults (documented in `ARCHITECTURE.md`); adjust if organizer clarifies.

---

## Phase 0 → Phase 1 Handoff

| Artifact | Location | Status |
|----------|----------|--------|
| Official requirements | `docs/OFFICIAL_REQUIREMENTS.md` | ✅ |
| Dataset analysis | `docs/DATASET_ANALYSIS.md` | ✅ |
| Prompt injection audit | `docs/PROMPT_INJECTION_AUDIT.md` | ✅ **Updated** |
| Compliance matrix | `docs/COMPLIANCE_MATRIX.md` | ✅ **Updated** |
| Architecture | `docs/ARCHITECTURE.md` | ✅ **Updated** |
| Intent test plan | `docs/INTENT_TEST_PLAN.md` | ✅ |
| Implementation plan | `docs/IMPLEMENTATION_PLAN.md` | ✅ **This file** |
| Original dataset | `data/twiggy_genie_v1/` | ✅ Preserved (SHA-256 verified) |

**Next action:** User approval to begin Phase 1 (repository initialization).