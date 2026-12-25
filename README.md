# Twiggy Genie

AI-powered food ordering agent for AccioJob India AI Open 2026 Round 2.

## Overview

Twiggy Genie is a conversational AI agent that helps users order food through natural language. It enforces strict guardrails for allergens, dietary preferences, budget limits, and confirmation flows — all backed by a deterministic backend.

## Features

- **Authentication**: JWT-based bearer token auth (register, login, refresh)
- **User Profiles**: Address, dietary preferences (VEG/NONVEG/JAIN), allergens, default budget
- **Restaurant Search**: Filter by city, cuisine, price band, open status
- **Cart Management**: Per-user isolated carts with guardrails (allergen, diet, restaurant consistency)
- **Order Flow**: Preview → Confirmation → Place → Track → Cancel
- **Human Approval**: Authenticated approval is required before placement, with a separate second approval for totals above ₹2,000
- **Guardrails**: Allergen, diet, budget, confirmation, reconfirmation (>₹2000), restaurant closed
- **Prompt Injection Defense**: Restaurant descriptions treated as opaque display strings
- **MCP Server**: 8 tools exposed via Streamable HTTP at `/mcp` with Bearer auth

## Quick Start

```bash
# Install dependencies
npm install

# Set up environment
cp .env.example .env
# Edit .env with your DATABASE_URL and JWT_SECRET

# Initialize database
npm run prisma:generate
npm run prisma:migrate

# Seed with original dataset (preserves R001-R120, D0001-D3000)
npm run db:seed

# Run tests
npm test

# Start development server
npm run dev
```

## Project Structure

```
src/
├── auth/           # Authentication (register, login, JWT, profile)
├── carts/          # Cart operations with guardrails
├── orders/         # Order preview, confirmation, placement, tracking, cancellation
├── restaurants/    # Search and menu retrieval
├── common/         # Prisma client, validation, errors, DB utilities
├── app.ts          # Fastify app setup
└── index.ts        # Entry point

tests/
├── setup.ts        # Test database setup and utilities
├── auth.test.ts    # Authentication tests
├── profiles.test.ts # Profile guardrail tests
├── carts.test.ts   # Cart ownership and isolation tests
├── orders.test.ts  # Order flow tests
├── restaurants.test.ts # Restaurant search/menu tests
└── guardrails.test.ts  # Cross-path guardrail enforcement tests

prisma/
├── schema.prisma   # Database schema (SQLite-compatible)
├── seed.ts         # Deterministic seed script
└── dev.db          # Development database
```

## Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `DATABASE_URL` | SQLite file path (dev) or PostgreSQL URL (prod) | `file:./dev.db` |
| `JWT_SECRET` | Secret for JWT signing (min 32 chars) | Required |
| `PORT` | HTTP server port | `3000` |
| `NODE_ENV` | Environment | `development` |
| `CONFIRMATION_EXPIRY_MINUTES` | Order confirmation expiry | `10` |
| `TRAVEL_SPEED_KMH` | Speed for ETA calculation | `25` |
| `HIGH_TOTAL_THRESHOLD` | Reconfirmation threshold (₹) | `2000` |

## API Endpoints

### Auth
- `POST /api/auth/register` - Register new user
- `POST /api/auth/login` - Login
- `POST /api/auth/refresh` - Refresh access token
- `GET /api/auth/me` - Get current user
- `POST /api/auth/profile` - Create/update profile
- `GET /api/auth/profile` - Get profile

### Restaurants
- `GET /api/restaurants` - Search restaurants
- `GET /api/restaurants/:id/menu` - Get menu

### Cart
- `GET /api/cart` - Get active cart
- `POST /api/cart/items` - Add item (with guardrails)
- `PATCH /api/cart/items/:dishId` - Update quantity
- `DELETE /api/cart/items/:dishId` - Remove item
- `DELETE /api/cart` - Clear cart

### Orders
- `POST /api/orders/preview` - Preview order (creates confirmation)
- `POST /api/orders/:confirmationId/approve` - Human approval (body `{ "stage": "INITIAL" | "HIGH_VALUE" }`)
- `POST /api/orders/place` - Place order with confirmation
- `GET /api/orders/:id` - Track order
- `POST /api/orders/:id/cancel` - Cancel order

## MCP Tools (at `/mcp`)

All tools require `Authorization: Bearer <token>` header:

1. `search_restaurants` - Search with filters
2. `get_menu` - Get restaurant menu
3. `add_to_cart` - Add item to cart
4. `view_cart` - View active cart
5. `preview_order` - Preview order
6. `place_order` - Place order with confirmation
7. `track_order` - Track order status
8. `cancel_order` - Cancel order

## Guardrails (Backend-Enforced)

| Guardrail | Enforcement Point |
|-----------|-------------------|
| Allergen | `addToCart`, `previewOrder`, `placeOrder` |
| Diet (VEG/JAIN) | `addToCart`, `previewOrder`, `placeOrder` |
| Budget | `previewOrder`, `placeOrder` |
| Confirmation | Authenticated approval changes `PENDING` to `APPROVED`, then placement atomically consumes it as `USED` |
| High-value approval (>₹2000) | Requires separate `INITIAL` and `HIGH_VALUE` approvals on the authenticated HTTP endpoint |
| Restaurant Closed | `addToCart` |
| Cross-User Isolation | All cart/order operations verify ownership |

## Testing

```bash
# Run all tests
npm test

# Run with coverage
npm run test:coverage

# Watch mode
npm run test:watch
```

## Agent Evaluation

Phase 6 includes a 43-scenario evaluation corpus that runs the real Fastify routes and official MCP TypeScript client against an isolated disposable database.

```bash
# Repeatable backend/MCP evaluation with deterministic agent fixtures
npm run eval:offline

# Live Groq evaluation (requires AI_API_KEY in the environment)
npm run eval:live

# Evaluation framework unit tests
npm run eval:test
```

Offline results measure regression behavior and do not represent live AI performance. Results and reproduction details are documented in [`docs/PHASE6_EVALUATION.md`](docs/PHASE6_EVALUATION.md); the runner writes JSON and Markdown reports under `evaluation/results/`.

## Database

- **Development**: SQLite (`file:./dev.db`)
- **Production**: PostgreSQL (change `provider` in `prisma/schema.prisma`)
- **Seed**: `npm run db:seed` loads original dataset (R001-R120, D0001-D3000)

## Security

- Restaurant descriptions returned as `display_description` (opaque strings)
- Agent prompt hardened against prompt injection
- All guardrails enforced at backend/service layer
- Bearer token required for all mutating operations
- Confirmation snapshots are generated from the authenticated user's server-side cart and profile
- MCP exposes order placement but has no order approval tool
- Cross-user access prevented by ownership checks

## License

MIT
