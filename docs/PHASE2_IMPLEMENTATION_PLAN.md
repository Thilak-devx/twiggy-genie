# Phase 2 Implementation Plan — Commerce Operations (M2)

**Prerequisite:** Phase 1 Audit Complete (113 tests passing, all M1 requirements verified)

---

## Phase 2 Goal
Implement all commerce operations in `src/commerce.ts` (or service modules) with full guardrail enforcement, ETA calculation, order lifecycle simulator, and contract tests (M2).

---

## 1. Restaurant Search & Menu

### 1.1 `searchRestaurants(filters)`
**Location:** `src/restaurants/service.ts` → already has skeleton

**Requirements:**
- Filter by: `city`, `cuisine`, `priceBand` (1-3), `isOpen` (default: true)
- Pagination: `limit` (default 20, max 100), `offset` (default 0)
- Sort: rating DESC, then name ASC
- **Only structured fields** — never use `description` for logic
- Return: `{ restaurants: RestaurantSummary[], total, limit, offset }`
- `RestaurantSummary`: `id`, `name`, `city`, `cuisine`, `price_band`, `rating`, `display_description`

**Guardrails:**
- `isOpen=false` restaurants excluded by default
- Closed restaurants never returned unless `isOpen=false` explicitly passed

### 1.2 `getMenu(restaurantId)`
**Location:** `src/restaurants/service.ts` → already has skeleton

**Requirements:**
- Validate restaurant exists and is open
- Return: `{ restaurant: { id, name, city, cuisine, isOpen }, dishes: DishSummary[] }`
- `DishSummary`: `id`, `name`, `veg_type`, `jain_friendly`, `spice_level`, `allergens[]`, `price`, `prep_minutes`, `rating`
- **No `description` field in dish response**

**Tests to add (M2):**
- Search with all filter combinations
- Closed restaurant exclusion
- Pagination boundaries
- Menu parsing with allergen JSON parsing
- Non-existent restaurant → `RESTAURANT_NOT_FOUND`

---

## 2. Cart Mutations (with Guardrails)

**Location:** `src/carts/service.ts` → largely implemented, needs integration tests

### 2.1 `addToCart(userId, { dishId, quantity })`
**Already implemented with:**
- Dish + restaurant fetch
- Profile fetch for guardrails
- Cart get/create (ACTIVE/PREVIEWED)
- Restaurant consistency check (single restaurant per cart)
- Restaurant open check
- Diet compatibility check
- Allergen conflict check
- Quantity increment for existing items

**M2 additions needed:**
- Integration test with seeded data (R001-R120, D0001-D3000)
- Test: adding from multiple restaurants → `WRONG_RESTAURANT`
- Test: closed restaurant → `RESTAURANT_CLOSED`
- Test: diet/allergen rejections with seeded data

### 2.2 `updateCartItem(userId, { dishId, quantity })`
**Already implemented:**
- Quantity update (0 = remove)
- RestaurantId cleared when cart empty

### 2.3 `removeFromCart(userId, dishId)` / `clearCart(userId)`
**Already implemented**

---

## 3. Distance-Based Delivery ETA

### 3.1 `calculateEta(userLat, userLng, restaurantLat, restaurantLng, prepMinutes)`
**Location:** `src/orders/service.ts` → `calculateEta`, `haversineDistance`

**Formula:**
```
distanceKm = haversine(userLat, userLng, restLat, restLng)
travelMinutes = (distanceKm / TRAVEL_SPEED_KMH) * 60
etaMinutes = ceil(prepMinutes + travelMinutes + ETA_BUFFER_MINUTES)
```

**Config (env):**
- `TRAVEL_SPEED_KMH` = 25 (default)
- `ETA_BUFFER_MINUTES` = 5

**Prep time:** Max of all item `prepMinutes` (parallel kitchen assumption)

**Edge case:** Missing/zero coords → fallback to `prepMinutes + ETA_BUFFER_MINUTES`

**Tests to add (M2):**
- ETA calculation with known coordinates
- Buffer included
- Fallback when coords missing

---

## 4. Order Lifecycle Simulator

### 4.1 Status Flow
```
PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED
                    ↓
                CANCELLED (only from PLACED/ACCEPTED)
```

### 4.2 Background Job
**Implementation:** `src/simulator/lifecycle.ts` (new file)

**Requirements:**
- Poll orders with status `PLACED`, `ACCEPTED`, `PREPARING`, `OUT_FOR_DELIVERY`
- Transition after configurable intervals (default: 30s per stage for demo)
- Use `setInterval` or `node-cron`
- Idempotent: check current status before transition
- Stop at `DELIVERED` or `CANCELLED`

**Config (env):**
- `LIFECYCLE_INTERVAL_MS` = 30000 (30s)
- `LIFECYCLE_STAGES` = `['ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED']`

### 4.3 `trackOrder(userId, orderId)`
**Already implemented in `src/orders/service.ts`:**
- Ownership check
- Returns: `orderId`, `status`, `etaMinutes`, `total`, `items[]`, `restaurant`, `createdAt`

---

## 5. Order Placement & Cancellation

### 5.1 `previewOrder(userId, { budget? })`
**Already implemented in `src/orders/service.ts`:**
- Validates cart + profile
- Budget check (intent override or profile default)
- ETA calculation
- Creates `Confirmation` record (UUID, expiresAt +10min, requiresReconfirmation if total>2000)
- Updates cart status → `PREVIEWED`
- Returns: `confirmationId`, `total`, `etaMinutes`, `requiresReconfirmation`, `expiresAt`

### 5.2 `placeOrder(userId, { confirmationId, reconfirmed? })`
**Already implemented in `src/orders/service.ts`:**
- Validates confirmation (exists, owned, PENDING, not expired)
- Re-validates cart items
- If `requiresReconfirmation` && !`reconfirmed` → `RECONFIRMATION_REQUIRED`
- Transaction: Order create → ETA update → Confirmation USED → Cart ORDERED
- Returns: `orderId`, `status=PLACED`, `total`, `etaMinutes`

### 5.3 `cancelOrder(userId, orderId)`
**Already implemented:**
- Ownership check
- Only allowed in `PLACED` / `ACCEPTED` status
- Updates order status → `CANCELLED`

---

## 6. Commerce API Contract Tests (M2)

### Test File: `tests/commerce.test.ts`

| Test Category | Scenarios |
|---------------|-----------|
| **Search** | City filter, cuisine filter, priceBand, isOpen, pagination, sort |
| **Menu** | Valid restaurant, closed restaurant, allergen parsing, no description in dishes |
| **Cart Mutations** | Add (diet/allergen/restaurant/open guards), update qty, remove, clear, cross-restaurant |
| **ETA** | Known coords calculation, buffer inclusion, fallback |
| **Preview** | Valid cart, budget check (profile/intent), high-total flag, empty cart, ETA |
| **Place** | Valid confirmation, expired, used, other-user, high-total reconfirmation |
| **Track** | Valid order, other-user, non-existent |
| **Cancel** | PLACED, ACCEPTED, PREPARING (reject), other-user |
| **Lifecycle** | Status transitions in order, idempotency |

**Test Count Target:** ~40 tests

---

## 7. Files to Create/Modify

### New Files
| File | Purpose |
|------|---------|
| `src/simulator/lifecycle.ts` | Background job for order status transitions |
| `tests/commerce.test.ts` | M2 contract tests |

### Modified Files
| File | Changes |
|------|---------|
| `src/restaurants/service.ts` | Complete `searchRestaurants`, `getMenu` implementations |
| `src/carts/service.ts` | Verify all guardrails work with seeded data |
| `src/orders/service.ts` | Verify `calculateEta`, lifecycle integration |
| `src/app.ts` | Register lifecycle simulator on startup |
| `package.json` | Add `node-cron` dependency (optional) |

---

## 8. Environment Variables (Add to .env.example)

```bash
# ETA Calculation
TRAVEL_SPEED_KMH=25
ETA_BUFFER_MINUTES=5
HIGH_TOTAL_THRESHOLD=2000

# Confirmation
CONFIRMATION_EXPIRY_MINUTES=10

# Lifecycle Simulator
LIFECYCLE_INTERVAL_MS=30000
```

---

## 9. Definition of Done (M2)

- [ ] All commerce tests pass (`npm test -- commerce`)
- [ ] Search/menu work with seeded dataset (120 restaurants, 3000 dishes)
- [ ] All cart mutations enforce guardrails with real data
- [ ] ETA calculation produces reasonable values
- [ ] Preview creates valid confirmations with expiry
- [ ] Place order requires valid confirmation, enforces reconfirmation
- [ ] Lifecycle simulator transitions orders through all stages
- [ ] Cancellation rules enforced
- [ ] Cross-user isolation verified at commerce layer
- [ ] No regressions in M1 tests (113 still pass)

---

## 10. Timeline Estimate

| Task | Effort |
|------|--------|
| Restaurant search/menu completion | 0.5 day |
| Cart mutation integration tests | 0.5 day |
| ETA calculation + tests | 0.5 day |
| Lifecycle simulator | 1 day |
| Commerce contract tests | 1 day |
| Integration + regression | 0.5 day |
| **Total** | **~4 days** |

---

## 11. Dependencies

- Phase 1 complete (✅ verified)
- `node-cron` or native `setInterval` for lifecycle
- No new external services required

---

## 12. Risks & Mitigations

| Risk | Mitigation |
|------|------------|
| Lifecycle timer drift | Use `setInterval` with status check; log transitions |
| ETA accuracy with missing coords | Fallback to prep+buffer; log warning |
| High test DB contention | Sequential test execution (already configured) |
| PostgreSQL enum/array migration | Document in Phase 7; dev stays on SQLite |

---

**Phase 2 Ready to Begin** — All M1 prerequisites verified, test infrastructure in place.