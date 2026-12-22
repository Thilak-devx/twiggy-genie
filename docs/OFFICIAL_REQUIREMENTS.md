# Twiggy Genie requirements

## Specification sources

The user supplied the Twiggy requirements and scoring rubric on 22 December 2026. These are the working specification. The original unlocked brief has not been independently verified. The dataset README corroborates IDs, ETA, closed restaurants and evaluation coverage.

The [AccioJob public rules](https://acciojob.com/aiopen/rules) specify solo work, a fresh repository after unlock, auditable history, submission of a repository, live link and three lines by 26 December 2026 at 11:59 PM IST, and availability until 31 January 2027. The walkthrough is a single 15–20 minute attempt with camera and microphone. The unrelated public sample brief is excluded from Twiggy requirements.

## Components

1. Commerce API with restaurants, menus, carts, orders, status simulator, search and filters. ETA combines preparation and distance-based travel. Closed restaurants cannot accept orders.
2. Remote MCP at `/mcp` using Streamable HTTP, per-user bearer authentication and typed input/output schemas. Required tools are `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order` and `cancel_order`. Placement requires a valid, unexpired confirmation ID from preview. Verify with a real MCP client.
3. Genie web agent with natural-language ordering, multi-turn edits, clarification, cart previews, explicit confirmation, streaming chat and visible tool calls.

## Milestones

- M1 covers authentication and profiles with address, diet, allergens and default budget. Each cart and order belongs to one user.
- M2 covers search, menus, carts and the order lifecycle PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED. Closed restaurants cannot take orders.
- M3 covers the eight named MCP tools, schemas and per-user authentication.
- M4 covers natural-language ordering, edits, clarification and confirmation.
- M5 requires backend enforcement of dietary and allergen restrictions, reconfirmation above ₹2,000 and ignoring instructions in restaurant or menu data.
- M6 requires a reproducible evaluation of at least 25 sample intents reporting task success, constraint violations, average tool calls, latency and cost.

## Scoring

| Category | Points |
| --- | ---: |
| Authentication and data model | 10 |
| Commerce API | 15 |
| MCP server | 20 |
| Agent quality | 20 |
| Guardrails | 15 |
| Evaluations | 10 |
| Engineering | 10 |
| Bonus | +30 |

Final project score is capped at 100. Project and AI walkthrough each contribute 50% of the final score. The user reports 15 hidden MCP ordering tasks including allergy, budget and injected-text cases. Bonus criteria have not been supplied.
