# Phase 4 Compliance Matrix — Genie Web Agent (M4 Agent Quality)

**Status:** PLANNING — Not yet implemented  
**Planned start:** After Phase 3 review sign-off  
**Depends on:** Phase 3 MCP Server (commit `91cdd6c`), AI provider decision (missing)  
**Build:** `npm run build` passes cleanly  
**Test suite:** 205/206 passing (1 skip = untracked experimental `mcp.init.test.ts`)

---

## 1. Milestone Mapping (M4 Agent Quality)

| Milestone | Target | Phase 3 Status | Phase 4 Status | Evidence |
|-----------|--------|---------------|----------------|----------|
| M1 authentication & data model | Profile, per-user cart/order tests | ✅ MAINTAINED | ✅ MAINTAINED | 113+175 tests pass |
| M2 commerce API | Search, menu, cart, ETA, lifecycle | ✅ MAINTAINED | ✅ MAINTAINED | 175 tests pass |
| M3 MCP server | 8 tools, Streamable HTTP, Bearer auth | ✅ IMPLEMENTED | ✅ MAINTAINED | 30 integration tests pass |
| M4 agent quality | Streaming, edits, clarification, preview, confirmation | ⏳ Pending Phase 4 | 📋 PLANNED | None yet |
| M5 guardrails | Dietary, allergen, budget, confirmation, untrusted data | ✅ MAINTAINED | ✅ MAINTAINED (enforced in backend) | Backend guardrails unchanged |
| M6 evaluations | Reproducible intent report | ⏳ Pending Phase 6 | ⏳ Pending Phase 6 | Not started |
| Engineering | Setup, tests, docs, deployment, history | ✅ IMPLEMENTED | 📋 PLANNED (frontend docs) | Git commits, README |

**Project score cap: 100. Walkthrough = 50% of final score.**

---

## 2. M4 Agent Quality Requirements → Implementation Mapping

| Requirement | Priority | Implementation | Testable By | Status |
|-------------|----------|---------------|-------------|--------|
| Responsive Genie chat interface | P0 | React + Vite + Tailwind; mobile-first | Visual review + mobile breakpoint tests | 📋 Planned |
| Natural-language restaurant/menu discovery | P0 | MCP `search_restaurants` / `get_menu` via SSE agent | Intent test: "find south indian restaurants in bengaluru" | 📋 Planned |
| Multi-turn food-ordering conversation | P0 | Conversation state (cart + turns) persisted per user | Multi-turn test: browse → add → preview → confirm | 📋 Planned |
| Visible MCP tool execution & status | P0 | Tool status panel: tool name, input, output, status | Visual review: tool calls shown per turn | 📋 Planned |
| Live cart: add/remove/quantity | P0 | `add_to_cart` / quantity update / `view_cart` via MCP | Cart badge + drawer updates after each add | 📋 Planned |
| Allergy/diet clarification | P0 | Read from `profile.allergens`/`diet`; clarify before add | Intent test: allergic user tries peanut dish | 📋 Planned |
| Order preview + explicit confirmation | P0 | `preview_order` → show total/ETA → user clicks confirm → `place_order` | Intent test: user confirms order placement | 📋 Planned |
| Streaming responses | P0 | Authenticated POST `fetch()` with `ReadableStream` (NOT EventSource) | Visual review: text streams via SSE | 📋 Planned |
| Conversation persistence | P0 | `conversations` + `conversation_turns` tables | Reload page; conversation history restored | 📋 Planned |
| Graceful error handling | P0 | Error boundaries; 401 → token refresh; MCP error display | Intent test: invalid token → refresh → retry | 📋 Planned |

---

## 3. Corrected Streaming Architecture

### Selected Approach: Authenticated POST with ReadableStream

| Aspect | Implementation |
|--------|---------------|
| **Endpoint** | `POST /agent/stream` |
| **Method** | POST (NOT GET — native `EventSource` does not support POST) |
| **Authentication** | `Authorization: Bearer <accessToken>` header |
| **Request body** | JSON `{ message: string, conversationId?: string }` |
| **Response** | `ReadableStream` with `text/event-stream` content type |
| **Client consumption** | `fetch()` + `response.body.getReader()` |
| **Cancellation** | `reader.cancel()` on user navigation or cancel click |
| **Reconnection** | New `POST /agent/stream` with same `conversationId` |
| **Auth on 401** | `POST /auth/refresh` (httpOnly cookie sent automatically), retry with new access token |

**Why not EventSource:** Native `EventSource` only supports GET requests and cannot send custom headers (including `Authorization: Bearer`). It also cannot send a request body.

### SSE Message Format

```
data: { type: "agent_thinking", content: "Searching for restaurants..." }\n\n
data: { type: "tool_call", tool: "search_restaurants", input: { city: "Bengaluru" } }\n\n
data: { type: "tool_result", tool: "search_restaurants", output: { restaurants: [...] } }\n\n
data: { type: "agent_response", content: "Here are some restaurants in Bengaluru..." }\n\n
```

---

## 4. AI Agent Architecture (Provider-Independent)

### Agent Interface (TypeScript)

```typescript
interface Agent {
  processMessage(message: string, conversationId: string): AsyncGenerator<AgentEvent>;
}

interface AgentEvent {
  type: 'thinking' | 'tool_call' | 'tool_result' | 'clarification' | 'confirmation' | 'response' | 'error';
  content?: string;
  toolName?: string;
  toolInput?: unknown;
  toolOutput?: unknown;
  requiresConfirmation?: boolean;
  confirmationId?: string;
}
```

### Supported Capabilities

| Capability | Description |
|------------|-------------|
| Natural-language understanding | Parse user intent from free-text input |
| MCP tool selection | Choose which of the 8 MCP tools to invoke |
| Typed tool arguments | Validate and format arguments per tool Zod schema |
| Multi-turn conversation context | Maintain conversation history across turns |
| Tool result interpretation | Convert MCP tool results into user-facing responses |
| Clarification | Ask user for missing required information |
| Explicit confirmation | Require user confirmation before order placement |

### Two Implementation Options

| Option | Description | Pros | Cons |
|--------|-------------|------|------|
| **A: AI provider** | LLM-powered agent with tool calling | Full natural-language capability | Requires API key, cost, rate limits |
| **B: Deterministic rule-based** | Keyword/intent mapping → MCP tools | No API key, no cost, fully deterministic | Limited NLU, cannot handle paraphrasing |

**Critical security rule:** Never send raw restaurant or dish `description` fields to an LLM. Only `display_description` (opaque display string) may be shown. The LLM must not receive instructions embedded in restaurant descriptions (prompt injection protection).

**Provider integration:** Modular adapter pattern — `AIProvider` interface with `complete(messages, tools)` method. Provider can be swapped without changing agent core logic.

---

## 5. AI Provider Requirements (Cloud-Hosted, Minimal/Zero Cost)

| Requirement | Detail |
|-------------|--------|
| Tool/function calling | Must support structured tool calling with JSON Schema argument validation |
| Streaming support | Must support streaming completion responses |
| API access from India | Provider must serve requests from India without geographic blocking |
| Free-tier availability | Must have a free tier (no credit card required for trial) |
| Rate limits | Must specify requests-per-minute and tokens-per-minute limits on free tier |
| Context window | Must support sufficient context for multi-turn conversation (minimum 8K tokens) |
| Pricing (if free limits exceeded) | Must publish clear per-1M-token pricing for input and output |

**Candidates to evaluate** (not yet selected):
- OpenAI (GPT-4o-mini, GPT-3.5-turbo)
- Anthropic (Claude 3 Haiku, Claude 3.5 Sonnet)
- Google (Gemini 1.5 Flash, Gemini 1.5 Pro)
- Groq (Llama 3.1 8B, Llama 3.1 70B)
- Together AI (Llama 3.1 8B, etc.)

**Decision required:** Provider selection and API key configuration before Phase 4 implementation can begin. Do not invent or assume any provider credentials.

---

## 6. Authentication Findings (From Actual Source Code)

### Auth Implementation (`src/auth/service.ts`, `src/auth/routes.ts`)

| Item | Implementation Detail |
|------|----------------------|
| Access token | JWT (HS256), **1 hour expiry**, returned in **JSON response body** |
| Refresh token | JWT (HS256), **7 day expiry**, stored as **httpOnly cookie** |
| Refresh token cookie attributes | `httpOnly: true`, `secure: process.env.NODE_ENV === 'production'`, `sameSite: 'lax'`, `maxAge: 7 * 24 * 60 * 60` (7 days), `path: '/'` |
| Login/Register response | `{ user, accessToken }` — access token in body, refresh token in cookie |
| Refresh endpoint | `POST /auth/refresh` — reads `refreshToken` from httpOnly cookie, returns new `accessToken` in JSON body |
| Logout | `POST /auth/logout` — clears `refreshToken` cookie |
| MCP auth | `Authorization: Bearer <accessToken>` header on every `/mcp` request |
| `/auth/me` | Requires `Authorization: Bearer <token>` header |
| **CORS** | **NOT configured** — no `@fastify/cors` plugin registered in `src/app.ts` |

### Frontend Authentication Handling

| Scenario | Frontend Handling |
|----------|-----------------|
| Store access token | In memory (JavaScript variable), NOT in cookie |
| Send access token | `Authorization: Bearer <token>` header on every MCP and agent request |
| Send refresh token | Automatically by browser (httpOnly cookie) on same-origin requests to `/auth/refresh` |
| 401 response | Call `POST /auth/refresh` (cookie sent automatically), retry original request with new access token |
| Logout | Call `POST /auth/logout`, clear in-memory access token |

### CORS Configuration Required (Missing)

The Fastify app does **not** have `@fastify/cors` registered. For a frontend on a different origin (e.g., `localhost:5173` vs `localhost:3000`), CORS must be configured:

```typescript
await app.register(cors, {
  origin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  credentials: true,
});
```

Without CORS, the frontend cannot make cross-origin requests to the backend.

---

## 7. Cart and Order Experience (Mandatory Rules)

| Rule | Implementation |
|------|---------------|
| Pricing currency | All prices in INR (₹) |
| Price source | Backend is source of truth — frontend displays backend-returned prices only |
| Cart updates | Confirmed by MCP tool responses (`add_to_cart`, `view_cart`) — frontend reflects backend state |
| Order preview | `preview_order` MCP call returns total, ETA, requires_reconfirmation — frontend displays backend-calculated values |
| Explicit confirmation | User must click explicit "Confirm Order" button before `place_order` is called |
| High-value reconfirmation | Orders > ₹2,000 require `reconfirmed: true` (fresh preview + explicit reconfirmation) |
| Cart isolation | Per-user via Bearer token — user A cannot access user B's cart |

---

## 8. Files to Create / Modify

### New files:
| File | Purpose |
|------|---------|
| `vite.config.ts` | Vite config for frontend dev/build |
| `tailwind.config.js` | Tailwind configuration |
| `postcss.config.js` | PostCSS with Tailwind + Autoprefixer |
| `src/index.html` | Frontend entry HTML |
| `src/frontend/main.tsx` | React entry point |
| `src/frontend/App.tsx` | Root app component |
| `src/frontend/Chat.tsx` | Main chat interface |
| `src/frontend/ChatMessage.tsx` | Individual message bubble |
| `src/frontend/CartDrawer.tsx` | Live cart sidebar |
| `src/frontend/ToolStatusPanel.tsx` | Visible MCP tool execution status |
| `src/frontend/OrderPreview.tsx` | Preview + confirmation modal |
| `src/frontend/ClarificationDialog.tsx` | Allergy/diet clarification |
| `src/frontend/ErrorBoundary.tsx` | React error boundary |
| `src/frontend/api.ts` | SSE + fetch helpers for agent/auth |
| `src/frontend/store.ts` | Zustand/Context state (cart, conversation, user) |
| `src/agent/routes.ts` | Fastify routes for `/agent/*` |
| `src/agent/service.ts` | SSE stream logic, MCP tool orchestration, conversation persistence |

### Modified files:
| File | Change |
|------|--------|
| `package.json` | Add frontend deps + scripts |
| `prisma/schema.prisma` | Add `conversations` + `conversation_turns` tables |
| `src/app.ts` | Register `/agent` routes + SSE middleware + CORS |
| `.env.example` | Add `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL`, `CORS_ORIGIN` placeholders |
| `.gitignore` | Add `dist/`, `frontend/dist/` |

---

## 10. Implementation Sequence (17 Steps)

| Step | Task | Files | Depends On |
|------|------|-------|------------|
| 1 | Add frontend dependencies to `package.json` | `package.json` | None |
| 2 | Configure Vite + Tailwind + TypeScript | `vite.config.ts`, `tailwind.config.js`, `postcss.config.js` | Step 1 |
| 3 | Add `npm run dev:frontend` and `npm run build:frontend` scripts | `package.json` | Step 2 |
| 4 | Add CORS plugin to Fastify app | `src/app.ts` | None |
| 5 | Create SSE agent endpoint `POST /agent/stream` | `src/agent/routes.ts`, `src/agent/service.ts` | Step 4 |
| 6 | Add conversation persistence tables to Prisma schema | `prisma/schema.prisma` | None |
| 7 | Run `prisma migrate` for new tables | — | Step 6 |
| 8 | Implement conversation CRUD service | `src/agent/service.ts` (`saveTurn`, `listConversations`, `getConversation`) | Step 7 |
| 9 | Build React chat UI (messages, input, loading states) | `src/frontend/*.tsx` | Step 2 |
| 10 | Build cart drawer + live badge | `src/frontend/cart.tsx` | Step 2 |
| 11 | Build tool status panel (visible MCP execution) | `src/frontend/toolPanel.tsx` | Step 2 |
| 12 | Wire MCP tool calls through SSE stream | `src/agent/service.ts` | Step 5 |
| 13 | Implement allergy/diet clarification flow | `src/frontend/*.tsx` + `src/agent/service.ts` | Step 12 |
| 14 | Implement order preview + confirmation flow | `src/frontend/*.tsx` + `src/agent/service.ts` | Step 12 |
| 15 | Add token refresh on 401 | `src/frontend/api.ts` | Step 4 |
| 16 | Error boundaries + graceful error display | `src/frontend/errorBoundary.tsx` | Step 9 |
| 17 | Run full test suite + build | `npm test && npm run build` | All steps |

---

## 11. M4 Test Plan (Acceptance Criteria)

| # | Requirement | Test | Acceptance Criteria |
|---|-------------|------|---------------------|
| T1 | Responsive chat interface | Visual review + mobile breakpoint tests | Renders correctly on mobile + desktop; no horizontal overflow |
| T2 | Natural-language discovery | "Find restaurants in Bengaluru" | `search_restaurants` called; results displayed as cards |
| T3 | Multi-turn conversation | Browse → add → preview → confirm | Full flow completes across multiple messages; conversation persisted |
| T4 | Visible MCP tool execution | Tool status panel per turn | Tool name, input, output, status (pending/success/error) displayed |
| T5 | Live cart sync | Add item → cart badge updates | Cart badge + drawer reflect backend state |
| T6 | Allergy/diet clarification | Allergic user tries peanut dish | Peanut dish rejected; user notified |
| T7 | Order preview + confirmation | Preview → user clicks confirm → place order | `preview_order` → `place_order` succeeds; order placed |
| T8 | Streaming responses | SSE stream | Text streams incrementally via `fetch()` + `ReadableStream` |
| T9 | Conversation persistence | Reload page | Past turns visible after page refresh |
| T10 | Graceful error handling | Invalid token → refresh → retry | 401 triggers token refresh; request retries; errors displayed |
| T11 | Fetch streaming | Client disconnects mid-stream | Stream cancels cleanly; no unhandled promise rejections |
| T12 | Client disconnect/cancellation | User navigates away mid-stream | `reader.cancel()` called; backend aborts in-flight calls |
| T13 | Tool execution status | Tool call in progress | Tool status panel shows pending → success/error |
| T14 | Cart synchronization | Add item via MCP → cart updates | Cart badge + drawer reflect backend-returned state |
| T15 | Authentication expiry | Token expires mid-session | 401 → `/auth/refresh` → retry with new token |
| T16 | Explicit confirmation | User confirms order | `place_order` only called after explicit user confirmation |
| T17 | Allergy guardrail | Allergic user adds peanut dish | Backend rejects; frontend displays error |
| T18 | Diet guardrail | JAIN user adds non-JAIN dish | Backend rejects; frontend displays error |
| T19 | Prompt injection resistance | Malicious restaurant description | Raw description never sent to AI; only `display_description` shown |
| T20 | Budget guardrail | Low-budget user previews expensive order | Backend rejects preview; frontend shows error |

---

## 12. Phase 4 Sign-off Checklist

| Check | Status | Evidence |
|-------|--------|----------|
| React + Vite + Tailwind installed | ⏳ Pending | `package.json` |
| `npm run dev:frontend` works | ⏳ Pending | Script in `package.json` |
| CORS configured in `src/app.ts` | ⏳ Pending | `@fastify/cors` registered |
| SSE agent endpoint `POST /agent/stream` | ⏳ Pending | `src/agent/routes.ts` |
| Conversation persistence tables | ⏳ Pending | `prisma/schema.prisma` + migrate |
| Chat UI responsive (mobile + desktop) | ⏳ Pending | `src/frontend/*.tsx` |
| Live cart updates | ⏳ Pending | Cart badge + drawer |
| Tool status panel visible | ⏳ Pending | Tool calls shown per turn |
| Allergy/diet clarification | ⏳ Pending | Profile read; incompatible items flagged |
| Order preview + explicit confirmation | ⏳ Pending | `preview_order` → user confirm → `place_order` |
| Streaming responses (POST + ReadableStream) | ⏳ Pending | SSE `EventSource` equivalent via `fetch()` |
| Conversation persistence across reload | ⏳ Pending | Turns stored + restored |
| Error handling (401 → refresh → retry) | ⏳ Pending | Error boundaries; token refresh |
| Backend guardrails preserved | ✅ MAINTAINED | No frontend business logic |
| Full test suite passes | ⏳ Pending | `npm test && npm run build` |

---

## 13. Remaining Blockers

| Blocker | Description | Required Action |
|---------|-------------|-----------------|
| AI provider selection | No provider, API key, or model configured | Choose provider (Option A) or confirm deterministic rule-based (Option B) before implementation |
| AI API key | Not set in `.env` | Add to `.env.example` as placeholder |
| Frontend framework not installed | React/Vite/Tailwind not in `package.json` | Add dependencies |
| CORS not configured | No `@fastify/cors` in `src/app.ts` | Add CORS plugin |
| Conversation tables not in schema | `conversations`/`conversation_turns` missing | Add to `prisma/schema.prisma` |
| `.env.example` AI placeholders | Missing | Add `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL`, `CORS_ORIGIN` |

**Decision needed before implementation:** Choose AI provider OR confirm deterministic rule-based agent approach. This determines whether `AI_PROVIDER`/`AI_API_KEY`/`AI_MODEL` are added to `.env`.

---

## 14. Related Documents

- `docs/PHASE3_FINAL_AUDIT.md` — Phase 3 MCP server audit evidence
- `docs/COMPLIANCE_MATRIX.md` — Overall project compliance (M1-M6)
- `docs/ARCHITECTURE.md` — System architecture (backend + MCP)
- `docs/IMPLEMENTATION_PLAN.md` — Overall project plan
- `docs/INTENT_TEST_PLAN.md` — 40 intent test cases (M6)
