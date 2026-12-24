# Phase 4 Baseline Report

Captured before Phase 4 security changes on 2026-12-24.

## Repository state

- HEAD: `0e02f0873827395d99827a0a33b080d87188b212`
- HEAD subject: `Phase 4: Add frontend infrastructure and MCP agent routes`
- HEAD author: THILAK S, committed 2026-12-24 22:44:17 +0530.
- Previous five commits:
  - `0e02f0873827395d99827a0a33b080d87188b212` Phase 4: Add frontend infrastructure and MCP agent routes
  - `f5d5f2e8f54626e5118d3442dc580fbdf711dc07` Phase 4: Add frontend infrastructure and MCP agent routes
  - `6b482cdcbdac99a8169d24fa2bf4b3e01c863a9a` Fix MCP route: pass userToken correctly to processAgentMessage
  - `f45b5fd8a00401b8d9b749869103fe31508f00b8` Phase 4: Add frontend infrastructure and MCP agent routes
  - `5721ac96b8e2f5d1b51472614811aa935255bb85` Phase 4: Add frontend infrastructure and MCP agent routes
- Initial worktree had one pre-existing modification in `src/agent/service.ts`. It adds database conversation turns to the agent request context. This work is retained.
- `.env`, `test.db`, and generated `dist/` were present locally. `.env` was not tracked or modified.
- No Prisma migration directory exists. The schema is applied to the SQLite test database with `prisma db push` when the database has no tables.
- Repository includes the TypeScript/Fastify backend, Prisma schema and seed, MCP server, React/Vite frontend, nine test files, and project documentation under `docs/`.

## Baseline verification

| Command | Result |
|---|---|
| `npm test` | Failed. 8 test files passed, 1 failed. 205 tests passed and 1 was skipped. `tests/mcp.init.test.ts` throws during suite setup because it calls `Server.setRequestHandler('tools/list', ...)` with an obsolete SDK API. |
| `npm run build` | Passed. |
| `npm run build:frontend` | Passed. Vite produced `dist/index.html` and the frontend bundle. |

## Findings relevant to Phase 4

- `previewOrder` calculates the total from the server cart, but the confirmation stores no cart snapshot or delivery address.
- `placeOrder` accepts a `PENDING` confirmation and trusts the `reconfirmed` request boolean for high-value orders.
- MCP `place_order` exposes that boolean and can place without an authenticated human approval step.
- Placement revalidates the cart before the transaction, then creates the order and marks the confirmation used inside a transaction. Cart data can change between validation and the transaction, and confirmation consumption is not an atomic conditional claim.
- The `OrderPreview` component reads display items and restaurant state from the client cart, calls placement directly, auto-sends `reconfirmed: true` for high-value orders, and does not show a placement result.
- The existing agent stream persists tool-call/result assistant turns as they arrive, so an interrupted request can leave incomplete assistant history. The current route also does not load earlier turns when processing a conversation.
