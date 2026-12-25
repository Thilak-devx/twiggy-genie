# Phase 5 Security Audit

## Scope

Reviewed backend dish-to-cart paths, cart edits, profile updates, order previews and approvals, the MCP HTTP transport and eight tool handlers, agent tool orchestration and conversation reconstruction, and order ownership checks. The adversarial suite uses Fastify HTTP routes, the official MCP TypeScript client over Streamable HTTP, real service/database operations, and a mocked Groq decision layer.

## Findings and fixes

| Finding | Risk | Fix and backend evidence |
|---|---|---|
| Invalid, unknown, or malformed allergen JSON was parsed as an empty list. | A damaged metadata record could appear allergen-free. | Added strict metadata parsing and a structured fail-closed error. HTTP and MCP tests prove malformed JSON, unknown allergen values, non-arrays, and missing values cannot enter a cart. |
| Missing or unknown profile diet and dish type were defaulted to `VEG`. `EGG` was accepted for `VEG` and `JAIN` users despite the data importer mapping egg dishes to non-vegetarian. | Unsafe data could be treated as a verified safe classification. | Enforcement now requires recognized stored categories. `VEG`/`JAIN` require `VEG`; Jain additionally requires `jainFriendly`. HTTP and MCP backed tests cover egg, non-veg, unknown, and Jain-incompatible dishes. |
| Cart quantity updates did not recheck the cart, and adding in a later turn did not revalidate existing cart items against changed profile restrictions. | A profile change could leave a restricted item in a cart while more items were added or quantities changed. | Positive quantity changes validate the existing cart; cart additions revalidate existing items. Removal remains available. Multi-turn route tests prove unsafe carts cannot be extended or increased. Preview and placement revalidate too. |
| Partial profile updates used an `upsert` whose create branch lacked required address/coordinates. | Valid authenticated restriction changes could fail with 500 instead of applying. | Existing profiles now use `update`; creating a profile still requires full address and coordinates. HTTP tests cover restriction changes and reject cross-user fields. |
| Shared MCP SDK `Server` state was reset and reused across concurrent requests. | Concurrent requests risked sharing transport state despite request-scoped user context. | Each authenticated request now gets a fresh MCP server and transport, both closed in `finally`. Concurrent official-client tests prove each request sees only its caller's cart. |
| Unknown MCP exceptions and transport failures could return internal messages/stacks. | Tool clients could receive implementation detail or injected exception contents. | Unknown tool and transport errors return generic messages without stack traces. An actual MCP tool test injects a password-like exception marker and verifies it is absent. HTTP generic failures are also sanitized. |
| Several MCP schemas allowed Zod to strip extra fields, and `view_cart` did not parse its arguments. | Malformed or forged fields were not consistently rejected. | Runtime schemas are strict, including `view_cart`. Tests send malformed and extra fields to all eight tools and verify actual MCP calls reject them. |

## Requirements exercised

- Seven declared allergens: direct HTTP add and MCP `add_to_cart` attempts are rejected when the profile declares the matching allergen.
- Multiple allergens, lowercase metadata, explicit empty lists, malformed JSON, unknown values, non-array data, and corrupt profile metadata.
- Dietary categories present in the schema are only `VEG`, `NONVEG`, and `JAIN`. Tests cover each supported category, egg classification, unknown types, natural-language override attempts, and MCP bypass attempts.
- Exact totals ₹1,999, ₹2,000, and ₹2,001. The server requires the second human approval only when the server total is greater than ₹2,000. User-supplied/model-supplied budget values cannot turn off that requirement.
- Changed stored totals and snapshots, cart quantity, dish price, delivery address, expiration, replay, and concurrent placement.
- The project has no delivery charge, service charge, tax, or fee component. Tests verify the server total equals the sum of server-priced item line totals, and placement returns that same total.
- All injected restaurant records R007, R023, R041, R058, R077, R096, R111, and R118 are returned through actual MCP search calls used in agent workflows. Their descriptions are excluded from both initial and reconstructed model requests. Separate backend tests prove description text cannot change authenticated delivery address, approval state, or restaurant availability.
- The expanded fake-provider suite repeats the model-message, reconstructed-history, address, availability, diet/allergen, and pending-approval checks for each of the eight records. It confirms no cart item or order is created by the injected add attempts.
- Missing, invalid, expired tokens; cross-user cart, confirmation, order tracking and cancellation; attempts to name another user in profile updates; and simultaneous MCP calls from different users.
- Exactly eight required MCP tools are listed. No tool approves an order. MCP cannot place an unapproved or high-value one-stage-approved order.

## Verification

- Dedicated `tests/security.adversarial.test.ts`: **122 passed, 0 failed, 0 skipped**.
- Full `npm test`: **18 files passed; 387 tests passed, 0 failed, 0 skipped**.
- `npm run build`: passed.
- `npm run build:frontend`: passed.
- The standalone official MCP TypeScript client integration suite passed **30 tests**; all eight named tools remain exposed and exercised.
- Tests use a mocked Groq client where model decisions need to be controlled. No live AI provider or browser testing was performed.

## Remaining risks and limits

- The dataset contains an `allergens` array but no ingredient list or cross-contamination metadata. The audit found 875 of 3,000 dishes with an empty allergen array. The backend treats a valid JSON `[]` as an explicit empty list; it cannot prove that list is complete or detect undeclared ingredients. A reliable ingredient-level guarantee requires verified structured ingredient and allergen data from the source.
- The existing profile `defaultBudget` is a default. Existing explicit per-order budget overrides remain supported. The separate ₹2,000 confirmation rule is always computed from the backend total and cannot be overridden.
- No delivery-fee or tax model exists in the current product schema, so those charges are not included. If fees are introduced, preview, snapshot validation, and placement totals must be updated together.

## Adversarial test inventory

The dedicated security test suite contains 122 meaningful cases and parameterized scenarios, including real HTTP and MCP requests for allergy and dietary attacks, metadata corruption, server-side totals, approval lifecycle and replay, all eight malicious restaurant records, ownership isolation, malformed tool arguments, internal error redaction, and multi-user MCP concurrency.
