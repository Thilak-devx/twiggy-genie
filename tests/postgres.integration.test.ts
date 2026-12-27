import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { buildApp } from '../src/server';
import { createPrismaClient, setPrismaClient } from '../src/common/prisma';
import { assertDatabaseSchemaReady } from '../src/common/readiness';
import { advanceOrderManually } from '../src/simulator/lifecycle';
import { testPrisma } from './setup';

const enabled = process.env.TWIGGY_POSTGRES_INTEGRATION === '1';
const describePostgres = describe.skipIf(!enabled);

type AuthUser = { id: string; token: string };
type DishFixture = { id: string; restaurantId: string; vegType: string; jainFriendly: boolean; allergens: string; price: number };

function allergenList(value: string): string[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map((item) => String(item).toUpperCase()) : [];
  } catch {
    return [];
  }
}

describePostgres('PostgreSQL application integration (explicit disposable database only)', () => {
  let db: PrismaClient;
  let app: FastifyInstance;
  let serverUrl: string;
  let safeDish: DishFixture;
  let nonVegDish: DishFixture;
  let peanutDish: DishFixture;
  let nonJainVegDish: DishFixture;

  beforeAll(async () => {
    if (!process.env.TWIGGY_POSTGRES_TEST_DATABASE_URL) {
      throw new Error('PostgreSQL integration must be launched with npm run test:postgres.');
    }
    vi.stubEnv('DATABASE_PROVIDER', 'postgresql');
    vi.stubEnv('DATABASE_URL', process.env.TWIGGY_POSTGRES_TEST_DATABASE_URL);
    vi.stubEnv('DIRECT_URL', process.env.TWIGGY_POSTGRES_TEST_DIRECT_URL ?? '');
    vi.stubEnv('AI_PROVIDER', 'mock');
    db = createPrismaClient('postgresql');
    await db.$connect();
    setPrismaClient(db);
    await assertDatabaseSchemaReady(db, 'postgresql');

    const [dishes, openRestaurants] = await Promise.all([
      db.dish.findMany({ take: 3000, orderBy: { id: 'asc' } }),
      db.restaurant.findMany({ where: { isOpen: true }, select: { id: true } }),
    ]);
    const openRestaurantIds = new Set(openRestaurants.map((restaurant) => restaurant.id));
    const fixtures = (dishes as DishFixture[]).filter((dish) => openRestaurantIds.has(dish.restaurantId));
    safeDish = fixtures.find((dish) => dish.vegType === 'VEG' && allergenList(dish.allergens).length === 0 && dish.price >= 21 && dish.price <= 2000)!;
    nonVegDish = fixtures.find((dish) => dish.vegType !== 'VEG')!;
    peanutDish = fixtures.find((dish) => allergenList(dish.allergens).includes('PEANUT'))!;
    nonJainVegDish = fixtures.find((dish) => dish.vegType === 'VEG' && !dish.jainFriendly)!;
    if (!safeDish || !nonVegDish || !peanutDish || !nonJainVegDish) {
      throw new Error('Seeded PostgreSQL dataset lacks a dish needed for a guardrail integration scenario.');
    }

    app = await buildApp();
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    if (!address || typeof address === 'string') throw new Error('Fastify did not open a TCP listener.');
    serverUrl = `http://127.0.0.1:${address.port}`;
  }, 60_000);

  afterAll(async () => {
    if (app) await app.close();
    if (db) await db.$disconnect();
    setPrismaClient(testPrisma);
    vi.unstubAllEnvs();
  });

  async function restaurantFor(dish: DishFixture) {
    const restaurant = await db.restaurant.findUnique({ where: { id: dish.restaurantId } });
    if (!restaurant) throw new Error('Seeded dish has no restaurant.');
    return restaurant;
  }

  async function registerUser(dish: DishFixture, diet = 'VEG', allergens: string[] = [], budget = 100000): Promise<AuthUser> {
    const restaurant = await restaurantFor(dish);
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        email: `pg-phase3-${randomUUID()}@example.test`,
        password: 'PostgresIntegration123!',
        address: 'PostgreSQL Integration Address',
        city: restaurant.city,
        lat: restaurant.lat,
        lng: restaurant.lng,
        diet,
        allergens,
        defaultBudget: budget,
      },
    });
    expect(response.statusCode).toBe(201);
    const body = response.json();
    return { id: body.user.id, token: body.accessToken };
  }

  function auth(token: string) {
    return { authorization: `Bearer ${token}` };
  }

  async function addDish(user: AuthUser, dish: DishFixture, quantity = 1) {
    return app.inject({
      method: 'POST', url: '/api/cart/items', headers: auth(user.token),
      payload: { dishId: dish.id, quantity },
    });
  }

  async function preview(user: AuthUser) {
    const response = await app.inject({ method: 'POST', url: '/api/orders/preview', headers: auth(user.token), payload: {} });
    expect(response.statusCode).toBe(200);
    return response.json() as { confirmationId: string; total: number; requiresReconfirmation: boolean };
  }

  async function approve(user: AuthUser, confirmationId: string, stage: 'INITIAL' | 'HIGH_VALUE') {
    return app.inject({
      method: 'POST', url: `/api/orders/${confirmationId}/approve`, headers: auth(user.token), payload: { stage },
    });
  }

  async function place(user: AuthUser, confirmationId: string) {
    return app.inject({ method: 'POST', url: '/api/orders/place', headers: auth(user.token), payload: { confirmationId } });
  }

  async function createPlacedOrder(user: AuthUser, dish: DishFixture, quantity = 1) {
    const added = await addDish(user, dish, quantity);
    expect(added.statusCode).toBe(201);
    const orderPreview = await preview(user);
    expect(orderPreview.requiresReconfirmation).toBe(false);
    expect((await approve(user, orderPreview.confirmationId, 'INITIAL')).statusCode).toBe(200);
    const placed = await place(user, orderPreview.confirmationId);
    expect(placed.statusCode).toBe(201);
    return { orderPreview, order: placed.json() as { orderId: string; status: string } };
  }

  it('verifies readiness, registration/profile updates, restaurant/menu retrieval, and PostgreSQL cart operations', async () => {
    const ready = await app.inject({ method: 'GET', url: '/ready' });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toEqual({ status: 'ready' });

    const user = await registerUser(safeDish);
    const profileUpdate = await app.inject({
      method: 'PATCH', url: '/api/auth/profile', headers: auth(user.token),
      payload: { address: 'Updated PostgreSQL Address' },
    });
    expect(profileUpdate.statusCode).toBe(200);
    expect(profileUpdate.json().profile.address).toBe('Updated PostgreSQL Address');

    const restaurant = await restaurantFor(safeDish);
    const search = await app.inject({ method: 'GET', url: `/api/restaurants?city=${encodeURIComponent(restaurant.city)}` });
    expect(search.statusCode).toBe(200);
    expect(search.json().restaurants.some((item: { id: string }) => item.id === restaurant.id)).toBe(true);
    const menu = await app.inject({ method: 'GET', url: `/api/restaurants/${restaurant.id}/menu` });
    expect(menu.statusCode).toBe(200);
    expect(menu.json().dishes.some((item: { id: string }) => item.id === safeDish.id)).toBe(true);

    const added = await addDish(user, safeDish, 2);
    expect(added.statusCode).toBe(201);
    expect(added.json().cart.items.some((item: { dishId: string; quantity: number }) => item.dishId === safeDish.id && item.quantity === 2)).toBe(true);
    const anotherUser = await registerUser(safeDish);
    const isolatedCart = await app.inject({ method: 'GET', url: '/api/cart', headers: auth(anotherUser.token) });
    expect(isolatedCart.statusCode).toBe(200);
    expect(isolatedCart.json().cart.items).toHaveLength(0);
  });

  it('enforces allergy, vegetarian, and Jain restrictions in PostgreSQL-backed cart writes', async () => {
    const allergyUser = await registerUser(peanutDish, 'NONVEG', ['PEANUT']);
    expect((await addDish(allergyUser, peanutDish)).statusCode).toBeGreaterThanOrEqual(400);
    const allergyCart = await app.inject({ method: 'GET', url: '/api/cart', headers: auth(allergyUser.token) });
    expect(allergyCart.json().cart.items).toHaveLength(0);

    const vegetarianUser = await registerUser(nonVegDish, 'VEG');
    expect((await addDish(vegetarianUser, nonVegDish)).statusCode).toBeGreaterThanOrEqual(400);

    const jainUser = await registerUser(nonJainVegDish, 'JAIN');
    expect((await addDish(jainUser, nonJainVegDish)).statusCode).toBeGreaterThanOrEqual(400);
  });

  it('requires ordinary human approval and atomically rejects concurrent or replayed placement', async () => {
    const user = await registerUser(safeDish);
    const otherUser = await registerUser(safeDish);
    expect((await addDish(user, safeDish)).statusCode).toBe(201);
    const orderPreview = await preview(user);
    expect((await place(user, orderPreview.confirmationId)).statusCode).toBeGreaterThanOrEqual(400);
    expect((await approve(otherUser, orderPreview.confirmationId, 'INITIAL')).statusCode).toBeGreaterThanOrEqual(400);
    expect((await place(otherUser, orderPreview.confirmationId)).statusCode).toBeGreaterThanOrEqual(400);
    expect((await approve(user, orderPreview.confirmationId, 'INITIAL')).statusCode).toBe(200);

    const outcomes = await Promise.all([
      place(user, orderPreview.confirmationId),
      place(user, orderPreview.confirmationId),
    ]);
    expect(outcomes.filter((response) => response.statusCode === 201)).toHaveLength(1);
    expect(outcomes.filter((response) => response.statusCode !== 201)).toHaveLength(1);
    expect((await place(user, orderPreview.confirmationId)).statusCode).toBeGreaterThanOrEqual(400);
  });

  it('requires separate high-value approval above ₹2,000', async () => {
    const quantity = Math.floor(2000 / safeDish.price) + 1;
    expect(quantity).toBeLessThanOrEqual(100);
    const user = await registerUser(safeDish, 'VEG', [], 100000);
    expect((await addDish(user, safeDish, quantity)).statusCode).toBe(201);
    const orderPreview = await preview(user);
    expect(orderPreview.total).toBeGreaterThan(2000);
    expect(orderPreview.requiresReconfirmation).toBe(true);

    expect((await approve(user, orderPreview.confirmationId, 'INITIAL')).statusCode).toBe(200);
    expect((await place(user, orderPreview.confirmationId)).statusCode).toBeGreaterThanOrEqual(400);
    expect((await approve(user, orderPreview.confirmationId, 'HIGH_VALUE')).statusCode).toBe(200);
    expect((await place(user, orderPreview.confirmationId)).statusCode).toBe(201);
    expect((await approve(user, orderPreview.confirmationId, 'HIGH_VALUE')).statusCode).toBeGreaterThanOrEqual(400);
  });

  it('enforces ownership, tracking, cancellation, and terminal lifecycle CAS updates', async () => {
    const owner = await registerUser(safeDish);
    const other = await registerUser(safeDish);
    const { order } = await createPlacedOrder(owner, safeDish);

    const tracked = await app.inject({ method: 'GET', url: `/api/orders/${order.orderId}`, headers: auth(owner.token) });
    expect(tracked.statusCode).toBe(200);
    expect(tracked.json().status).toBe('PLACED');
    expect((await app.inject({ method: 'GET', url: `/api/orders/${order.orderId}`, headers: auth(other.token) })).statusCode).toBeGreaterThanOrEqual(400);
    expect((await app.inject({ method: 'POST', url: `/api/orders/${order.orderId}/cancel`, headers: auth(other.token) })).statusCode).toBeGreaterThanOrEqual(400);

    await expect(advanceOrderManually(order.orderId)).resolves.toBe('ACCEPTED');
    const cancelled = await app.inject({ method: 'POST', url: `/api/orders/${order.orderId}/cancel`, headers: auth(owner.token) });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json().status).toBe('CANCELLED');
    await expect(advanceOrderManually(order.orderId)).rejects.toThrow(/terminal state/i);
    expect((await db.order.findUniqueOrThrow({ where: { id: order.orderId } })).status).toBe('CANCELLED');

    const raced = await createPlacedOrder(owner, safeDish);
    const [advance, cancellation] = await Promise.allSettled([
      advanceOrderManually(raced.order.orderId),
      app.inject({ method: 'POST', url: `/api/orders/${raced.order.orderId}/cancel`, headers: auth(owner.token) }),
    ]);
    if (advance.status === 'fulfilled') expect(advance.value).toBe('ACCEPTED');
    else expect(String(advance.reason)).toMatch(/terminal state|status changed/i);
    expect(cancellation.status).toBe('fulfilled');
    if (cancellation.status === 'fulfilled') expect(cancellation.value.statusCode).toBe(200);
    expect((await db.order.findUniqueOrThrow({ where: { id: raced.order.orderId } })).status).toBe('CANCELLED');
  });

  it('authenticates MCP and executes all eight required tools against PostgreSQL', async () => {
    const user = await registerUser(safeDish);
    const deniedClient = new Client({ name: 'twiggy-postgres-invalid-auth', version: '1.0.0' });
    const deniedTransport = new StreamableHTTPClientTransport(new URL(`${serverUrl}/mcp`), {
      requestInit: { headers: { authorization: 'Bearer invalid-postgres-integration-token' } },
    });
    await expect(deniedClient.connect(deniedTransport)).rejects.toThrow();
    await deniedClient.close().catch(() => undefined);

    const client = new Client({ name: 'twiggy-postgres-integration', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${serverUrl}/mcp`), {
      requestInit: { headers: auth(user.token) },
    });
    try {
      await client.connect(transport);
      const tools = await client.listTools();
      expect(tools.tools.map((tool) => tool.name).sort()).toEqual([
        'add_to_cart', 'cancel_order', 'get_menu', 'place_order',
        'preview_order', 'search_restaurants', 'track_order', 'view_cart',
      ]);

      const restaurant = await restaurantFor(safeDish);
      const search = await client.callTool({ name: 'search_restaurants', arguments: { city: restaurant.city, limit: 5 } });
      expect(search.isError).not.toBe(true);
      expect((await client.callTool({ name: 'get_menu', arguments: { restaurant_id: restaurant.id } })).isError).not.toBe(true);
      expect((await client.callTool({ name: 'add_to_cart', arguments: { dish_id: safeDish.id, quantity: 1 } })).isError).not.toBe(true);
      expect((await client.callTool({ name: 'view_cart', arguments: {} })).isError).not.toBe(true);

      const previewResult = await client.callTool({ name: 'preview_order', arguments: {} });
      expect(previewResult.isError).not.toBe(true);
      const previewContent = (previewResult as unknown as { content: Array<{ type: string; text?: string }> }).content;
      const previewText = previewContent.find((part) => part.type === 'text' && typeof part.text === 'string')?.text;
      if (!previewText) throw new Error('MCP preview did not return its structured text result.');
      const confirmationId = (JSON.parse(previewText) as { confirmation_id: string }).confirmation_id;
      await expect(client.callTool({ name: 'place_order', arguments: { confirmation_id: confirmationId } })).rejects.toThrow(/approval/i);
      expect((await approve(user, confirmationId, 'INITIAL')).statusCode).toBe(200);
      const placed = await client.callTool({ name: 'place_order', arguments: { confirmation_id: confirmationId } });
      expect(placed.isError).not.toBe(true);
      const placedContent = (placed as unknown as { content: Array<{ type: string; text?: string }> }).content;
      const placedText = placedContent.find((part) => part.type === 'text' && typeof part.text === 'string')?.text;
      if (!placedText) throw new Error('MCP place_order did not return its structured result.');
      const orderId = (JSON.parse(placedText) as { order_id: string }).order_id;
      expect((await client.callTool({ name: 'track_order', arguments: { order_id: orderId } })).isError).not.toBe(true);
      expect((await client.callTool({ name: 'cancel_order', arguments: { order_id: orderId } })).isError).not.toBe(true);
    } finally {
      await client.close();
    }
  });
});
