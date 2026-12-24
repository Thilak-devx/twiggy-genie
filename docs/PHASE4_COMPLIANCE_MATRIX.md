# Phase 4 Compliance Matrix

**Status:** Implemented and verified on the local SQLite test database.

## Security and order flow

| Requirement | Implementation | Evidence |
|---|---|---|
| Server-authoritative preview | Preview derives item names, quantities, restaurant, delivery address, current prices, and total from the authenticated user's database records. | `tests/order-approval.test.ts` checks forged client totals and snapshots are ignored. |
| Human approval | `POST /api/orders/:confirmationId/approve` verifies token, owner, expiry, and current snapshot. Ordinary orders move `PENDING` to `APPROVED`. | HTTP route tests cover successful, missing-token, cross-user, and expired approval. |
| High-value approval | Orders above ₹2,000 need separate `INITIAL` and `HIGH_VALUE` approval requests. The MCP schema does not expose approval or `reconfirmed`. | HTTP tests prove placement fails after only the first approval and succeeds after the second. MCP integration verifies there is no approval tool. |
| Actual order validation | Placement compares cart line identity, names, quantities, server prices, restaurant, address, coordinates, and total against the stored snapshot. | HTTP route tests alter quantity, price, restaurant, address, and total. |
| Atomic placement | An approved confirmation is conditionally changed to `USED` inside the transaction that validates the cart, creates the order, and updates cart status. | Tests cover rollback after a changed quantity, reuse, and concurrent placement. |
| Structured errors | Existing AppError JSON responses carry a code, message, and optional details. | Route tests assert error status and code. |

## Agent history and streaming

| Requirement | Implementation | Evidence |
|---|---|---|
| Multiple tool calls | Assistant tool-call records preserve each distinct MCP `tool_call_id`; tool results are saved as separate tool turns and reconstructed in order. | `tests/agent.persistence.test.ts` checks database reconstruction. |
| Current user message | Conversation history is loaded before the current user turn is persisted, then the current text is appended once to the model request. | Mocked Groq test checks exactly one occurrence. |
| Disconnect handling | Request disconnect aborts the agent signal. Incomplete assistant and tool turns are not persisted. | HTTP fetch cancellation test checks the stream stops and only the user turn remains. |
| Prompt injection handling | Restaurant and dish description fields are removed from prior tool results before reconstruction for the model. | Mocked Groq test checks injected description text is absent. |

## Verification

- Baseline at `0e02f0873827395d99827a0a33b080d87188b212`: 205 passed, 1 skipped, and the suite exited with one setup failure from an obsolete MCP SDK `setRequestHandler` call.
- Final `npm test`: 11 test files passed, 222 tests passed, 0 skipped, 0 failed.
- Targeted MCP, order approval, and agent persistence run: 4 files passed, 47 tests passed.
- `npm run build`: passed.
- `npm run build:frontend`: passed.
- Browser verification: not performed.
- Live Groq/provider verification: not performed. Agent tests mock Groq.
- Prisma 5.22.0 `migrate deploy` was verified against a fresh disposable SQLite database with `RUST_LOG=info`. The inherited `RUST_LOG=warn` reproduces Prisma's empty schema-engine error. The configured `prisma/dev.db` has no migration history and does not yet match the initial migration; its safe baseline procedure and results are documented in `PRISMA_MIGRATION_VERIFICATION.md`.
