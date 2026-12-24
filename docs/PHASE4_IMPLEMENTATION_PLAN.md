# Phase 4 Implementation Plan — Genie Web Agent

**Status:** Historical plan. Phase 4 implementation details and current evidence are in `PHASE4_COMPLIANCE_MATRIX.md`.
**Target:** M4 Agent Quality (streaming, edits, clarification, preview, confirmation demonstrations)  
**Depends on:** Phase 3 MCP Server (complete, commit `91cdd6c`)  
**Prerequisites:** Frontend framework, AI provider configuration (both MISSING — see §6)

---

## 1. Existing Foundation (What We Have)

| Layer | Technology | Status |
|-------|-----------|--------|
| Backend API | Fastify (Node.js/TypeScript) | ✅ Running |
| Auth | JWT Bearer via `jose` (HS256) | ✅ `verifyAccessToken`, `refreshAccessToken` |
| Commerce services | `src/restaurants`, `src/carts`, `src/orders` | ✅ All guardrails enforced |
| MCP transport | Streamable HTTP at `/mcp` | ✅ 8 tools, Bearer auth |
| Database | Prisma + SQLite (dev) / PostgreSQL (prod) | ✅ 120 restaurants, 3000 dishes |
| Frontend | **None** | ❌ No React/Vite/Next.js, no .tsx files |
| Styling | **None** | ❌ No Tailwind/CSS framework |
| AI provider | **None configured** | ❌ No API key, no model, no SDK |
| State management | **None** | ❌ No conversation/cart persistence on frontend |
| CORS | **Not configured** | ❌ No `@fastify/cors` plugin registered in `src/app.ts` |

**Already configured (do not duplicate):**
- `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order` via MCP `/mcp`
- Bearer token auth (JWT) — access token in JSON response body, refresh token in httpOnly cookie
- Allergy/diet/budget/closed-restaurant/reconfirmation guardrails — enforced in backend, NOT frontend
- Confirmation flow: server-generated preview → authenticated human approval → placement. High-value orders require a second human approval.

---

## 2. Phase 4 Deliverables (M4 Agent Quality)

| # | Requirement | Implementation Approach |
|---|-------------|------------------------|
| 1 | Professional responsive Genie chat interface | React + Vite + Tailwind CSS, mobile-first responsive layout |
| 2 | Natural-language restaurant and menu discovery | Agent calls `search_restaurants` / `get_menu` via MCP, renders results as cards/lists |
| 3 | Multi-turn food-ordering conversations | Conversation state in frontend state; user can browse → add → preview → confirm across multiple messages |
| 4 | Visible MCP tool execution and status | Tool call panel showing tool name, input, output, status (pending/success/error) per turn |
| 5 | Live cart with add/remove/quantity updates | Cart state synced via `view_cart` / `add_to_cart` / quantity update; live badge + drawer |
| 6 | Allergy and dietary clarification | Read from user profile (`diet`, `allergens`); clarify before adding incompatible items |
| 7 | Order preview and explicit confirmation before placement | `preview_order` → show total/ETA/requires_reconfirmation → user clicks "Confirm" → `place_order` |
| 8 | Streaming responses | Authenticated POST `fetch()` with `ReadableStream` response reader (NOT native `EventSource`, which does not support POST or custom headers) |
| 9 | Conversation persistence | Store conversation turns in database (new `conversations` + `conversation_turns` tables) |
| 10 | Graceful error handling | Error boundaries, retry on 401 (token refresh), structured MCP error display |

---

## 3. Frontend Technology Stack (Missing — Must Be Added)

The project currently has **zero frontend dependencies**. The following must be added to `package.json`:

| Category | Recommended | Version | Purpose |
|----------|-------------|---------|---------|
| Framework | `react` + `react-dom` | ^19 | UI framework |
| Build tool | `vite` | ^6 | Dev server + build |
| TypeScript | `@vitejs/plugin-react` + `@types/react` | — | TSX support |
| Styling | `tailwindcss` + `postcss` + `autoprefixer` | ^3 | Responsive styling |
| Icons | `lucide-react` | ^0.4 | Clean icons |
| HTTP client | `fetch` (native, built into browser) | — | MCP SSE / auth calls |
| State | React `useState`/`useReducer` + `useContext` | — | Cart + conversation state |
| Forms | `react-hook-form` + `@hookform/resolvers` + `zod` | — | Form validation (reuse zod schemas) |

**No AI provider SDK should be added** — there is no API key, no model selected, no free-tier capability configured. The frontend talks to the MCP backend over HTTP/SSE; any LLM reasoning would need a backend AI route (not yet configured).

---

## 4. Corrected Streaming Architecture (Mandatory Fix)

### Problem with Original Plan

The original plan proposed `POST /agent/stream` with native browser `EventSource`. **This will not work** because:
- `EventSource` only supports `GET` requests
- `EventSource` cannot send custom headers (including `Authorization: Bearer`)
- `EventSource` cannot send a request body

### Selected Architecture: Authenticated POST with ReadableStream

**Endpoint:** `POST /agent/stream`  
**Authentication:** `Authorization: Bearer <accessToken>` header  
**Request body:** JSON `{ message: string, conversationId?: string }`  
**Response:** `ReadableStream` with `text/event-stream` content type

**Flow:**
1. Frontend calls `fetch('/agent/stream', { method: 'POST', headers: { 'Authorization': 'Bearer <token>', 'Content-Type': 'application/json' }, body: JSON.stringify({ message, conversationId }) })`
2. Backend verifies the Bearer token, processes the message through the agent/MCP pipeline
3. Backend returns a `ReadableStream` with SSE-formatted chunks (`data: {...}\n\n`)
4. Frontend reads the stream via `response.body.getReader()` and renders chunks incrementally
5. Client can cancel the stream by calling `reader.cancel()` (user navigates away or clicks cancel)

**Authentication handling:**
- Access token stored in frontend memory (returned in JSON body from `/auth/login` or `/auth/register`)
- Sent as `Authorization: Bearer <token>` header on the POST request
- Refresh token is httpOnly cookie — automatically sent by browser on same-origin requests to `/auth/refresh`
- On 401 response: frontend calls `POST /auth/refresh` (cookie sent automatically), retries the original stream request with new access token

**Disconnect handling:**
- Client calls `reader.cancel()` when user navigates away or clicks cancel
- Backend detects stream closure and aborts in-flight MCP calls
- Server cleans up any partial conversation state

**Reconnection behavior:**
- Client can reconnect by opening a new `POST /agent/stream` with the same `conversationId`
- Backend resumes conversation context from persisted turns

### Alternative Considered (Rejected)
- **POST to initiate + GET SSE:** Requires two requests, session correlation via conversationId, more complex client state management. Rejected in favor of single-request POST + ReadableStream.

---

## 5. AI Agent Architecture (Provider-Independent)

### Provider-Independent Agent Interface

The agent interface must support:

| Capability | Description |
|------------|-------------|
| Natural-language understanding | Parse user intent from free-text input |
| MCP tool selection | Choose which of the 8 MCP tools to invoke |
| Typed tool arguments | Validate and format arguments per tool Zod schema |
| Multi-turn conversation context | Maintain conversation history across turns |
| Tool result interpretation | Convert MCP tool results into user-facing responses |
| Clarification | Ask user for missing required information |
| Explicit confirmation | Require user confirmation before order placement |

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

**Deterministic fallback (Option B):** Keyword/intent pattern matching maps user input to MCP tools. Does NOT use an LLM. Limitations: cannot handle paraphrased or novel phrasings, cannot understand context beyond keyword matching, cannot synthesize information across multiple tool results.

**AI provider option (Option A):** If a provider is configured, the agent uses LLM for NLU and tool selection. The provider integration must be modular (adapter pattern) so the provider can be swapped without changing the agent core.

**Critical security rule:** Never send raw restaurant or dish `description` fields to an LLM. Only `display_description` (opaque display string) may be shown to the user. The LLM must not receive instructions embedded in restaurant descriptions (prompt injection protection).

---

## 6. AI Provider Requirements (Cloud-Hosted, Minimal/Zero Cost)

| Requirement | Detail |
|-------------|--------|
| Tool/function calling | Must support structured tool calling with JSON Schema argument validation |
| Streaming support | Must support streaming completion responses (SSE or WebSocket) |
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

**Provider integration:** Modular adapter pattern — `AIProvider` interface with `complete(messages, tools)` method. Provider can be swapped without changing agent core logic.

---

## 7. Authentication Verification (From Actual Source Code)

### Auth Implementation Summary (`src/auth/service.ts`, `src/auth/routes.ts`)

| Item | Implementation |
|------|---------------|
| Access token | JWT (HS256), 1 hour expiry, returned in JSON response body |
| Refresh token | JWT (HS256), 7 day expiry, stored as **httpOnly cookie** |
| Refresh token cookie | `httpOnly: true`, `secure: production`, `sameSite: 'lax'`, `maxAge: 7 days`, `path: '/'` |
| Login response | `{ user, accessToken }` (access token in body, refresh token in cookie) |
| Register response | `{ user, accessToken }` (access token in body, refresh token in cookie) |
| Refresh endpoint | `POST /auth/refresh` — reads `refreshToken` from httpOnly cookie, returns new `accessToken` in JSON body |
| Logout | `POST /auth/logout` — clears `refreshToken` cookie |
| MCP auth | `Authorization: Bearer <accessToken>` header on every `/mcp` request |
| `/auth/me` | Requires `Authorization: Bearer <token>` header |
| CORS | **NOT configured** — no `@fastify/cors` plugin registered in `src/app.ts` |

### Frontend Authentication Handling

| Scenario | Frontend Handling |
|----------|-----------------|
| Store access token | In memory (JavaScript variable), NOT in cookie |
| Send access token | `Authorization: Bearer <token>` header on every MCP and agent request |
| Send refresh token | Automatically by browser (httpOnly cookie) on same-origin requests to `/auth/refresh` |
| 401 response | Call `POST /auth/refresh` (cookie sent automatically), retry original request with new access token |
| Logout | Call `POST /auth/logout`, clear in-memory access token |

### CORS Configuration Required

The Fastify app does **not** have `@fastify/cors` registered. For a frontend on a different origin (e.g., `localhost:5173` vs `localhost:3000`), CORS must be configured:

```typescript
await app.register(cors, {
  origin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  credentials: true,
});
```

Without CORS, the frontend cannot make cross-origin requests to the backend.

---

## 8. Cart and Order Experience (Mandatory Rules)

| Rule | Implementation |
|------|---------------|
| Pricing currency | All prices in INR (₹) |
| Price source | Backend is source of truth — frontend displays backend-returned prices only |
| Cart updates | Confirmed by MCP tool responses (`add_to_cart`, `view_cart`) — frontend reflects backend state |
| Order preview | `preview_order` MCP call returns total, ETA, requires_reconfirmation — frontend displays backend-calculated values |
| Explicit confirmation | User must click explicit "Confirm Order" button before `place_order` is called |
| High-value reconfirmation | Orders > ₹2,000 require a second authenticated human approval |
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

## 9. Guardrails Preservation (DO NOT BYPASS)

| Guardrail | Enforced Where | Frontend Role |
|-----------|---------------|---------------|
| Allergy check | `addToCart` backend | Display warning; never bypass |
| Diet check | `addToCart` backend | Show compatible items; never override |
| Budget check | `previewOrder` backend | Show total; block if over budget |
| Confirmation flow | `preview_order` → `place_order` | Require explicit user "Confirm" click |
| High-total reconfirmation (>₹2000) | Authenticated order approval endpoint requires a separate `HIGH_VALUE` stage | Covered by backend route tests |
| Closed restaurant | `addToCart`/`previewOrder` backend | Filter out closed restaurants |
| Untrusted descriptions | `display_description` only | Never send raw description to any AI |
| Per-user isolation | Bearer token on every MCP call | Send `Authorization: Bearer <token>` |

**Frontend must NOT:**
- Re-implement any business logic (search filtering, price calculation, ETA)
- Bypass any backend guardrail
- Store or send raw restaurant/dish descriptions to an AI provider
- Make direct database queries (all data via MCP / HTTP API)

---

## 9. Implementation Sequence (15 Steps)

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

## 10. Remaining Dependencies (Before Phase 4 Can Start)

| Dependency | Status | Needed For |
|------------|--------|------------|
| AI provider selection & API key | ❌ Missing | Natural-language understanding |
| Frontend framework (React/Vite) | ❌ Not installed | UI |
| CSS framework (Tailwind) | ❌ Not installed | Responsive styling |
| `npm install` for frontend deps | ❌ Not run | Development |
| CORS configuration in `src/app.ts` | ❌ Not configured | Cross-origin frontend requests |
| Decision: rule-based agent vs AI provider | ❌ Not made | Determines architecture |
| Conversation persistence tables | ❌ Not in Prisma schema | Conversation history |
| `.env.example` AI provider placeholders | ❌ Not added | Provider configuration |

**Blocker:** AI provider selection is required before any natural-language work can begin. Without it, the frontend can only offer deterministic button-driven ordering (not conversational).

---

## 11. Estimated Effort

| Phase | Weeks | Notes |
|-------|-------|-------|
| Frontend setup (Vite + React + Tailwind) | 1 | No existing frontend infra |
| CORS configuration + SSE agent endpoint | 1 | Reuses existing MCP client |
| Conversation persistence | 0.5 | New Prisma tables + service |
| Chat UI + cart + tool panel | 1.5 | Standard React components |
| Clarification + preview/confirmation flow | 1 | Multi-turn state management |
| Error handling + token refresh | 0.5 | Error boundaries, 401 handling |
| Testing + build | 0.5 | Vitest + tsc |
| **Total** | **~5.5 weeks** | Depends on AI provider decision |

**Blocker:** AI provider selection is required before any natural-language work can begin. Without it, the frontend can only offer deterministic button-driven ordering (not conversational).
