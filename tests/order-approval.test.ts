import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../src/server';
import { addToCart } from '../src/carts/service';
import { createTestUserWithProfile, getValidAccessToken, testPrisma, uniqueId } from './setup';

describe('Order approval and placement HTTP integration', () => {
  let app: FastifyInstance;
  let restaurantId: string;
  let secondRestaurantId: string;
  let regularDishId: string;
  let expensiveDishId: string;
  let user: Awaited<ReturnType<typeof createTestUserWithProfile>>;
  let token: string;

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    const restaurant = await testPrisma.restaurant.create({
      data: {
        id: uniqueId('R'), name: 'Approval Test Restaurant', city: 'Bengaluru', cuisine: 'Test',
        description: 'Test restaurant', lat: 12.97, lng: 77.59, rating: 4.5,
        openHours: '10:00-23:00', isOpen: true, priceBand: 2,
      },
    });
    restaurantId = restaurant.id;
    const secondRestaurant = await testPrisma.restaurant.create({
      data: {
        id: uniqueId('R'), name: 'Second Test Restaurant', city: 'Bengaluru', cuisine: 'Test',
        description: 'Test restaurant two', lat: 12.98, lng: 77.60, rating: 4.2,
        openHours: '10:00-23:00', isOpen: true, priceBand: 2,
      },
    });
    secondRestaurantId = secondRestaurant.id;
    const regularDish = await testPrisma.dish.create({
      data: {
        id: uniqueId('D'), restaurantId, name: 'Regular Dish', vegType: 'VEG', jainFriendly: true,
        spiceLevel: 1, allergens: '[]', price: 200, prepMinutes: 15, rating: 4.5,
      },
    });
    regularDishId = regularDish.id;
    const expensiveDish = await testPrisma.dish.create({
      data: {
        id: uniqueId('D'), restaurantId, name: 'Premium Dish', vegType: 'VEG', jainFriendly: true,
        spiceLevel: 1, allergens: '[]', price: 2500, prepMinutes: 20, rating: 4.8,
      },
    });
    expensiveDishId = expensiveDish.id;
    user = await createTestUserWithProfile({
      email: `approval-${Date.now()}-${Math.random()}@test.com`, diet: 'VEG', allergens: [],
      defaultBudget: 10000, address: 'Original Delivery Address', lat: 12.9716, lng: 77.5946,
    });
    token = await getValidAccessToken(user.id, user.email);
  });

  async function createPreview(dishId = regularDishId, payload: Record<string, unknown> = {}) {
    await addToCart(user.id, { dishId, quantity: 1 });
    const response = await app.inject({
      method: 'POST', url: '/api/orders/preview',
      headers: { Authorization: `Bearer ${token}` }, payload,
    });
    expect(response.statusCode).toBe(200);
    return response.json() as { confirmationId: string; total: number; requiresReconfirmation: boolean };
  }

  async function approve(confirmationId: string, stage: 'INITIAL' | 'HIGH_VALUE' = 'INITIAL', authToken = token) {
    return app.inject({
      method: 'POST', url: `/api/orders/${confirmationId}/approve`,
      headers: { Authorization: `Bearer ${authToken}` }, payload: { stage },
    });
  }

  async function place(confirmationId: string, authToken = token, payload: Record<string, unknown> = {}) {
    return app.inject({
      method: 'POST', url: '/api/orders/place',
      headers: { Authorization: `Bearer ${authToken}` },
      payload: { confirmationId, ...payload },
    });
  }

  it('derives preview total and snapshot from the server cart', async () => {
    const preview = await createPreview(regularDishId, {
      totalAmount: 1,
      cartSnapshot: [{ dishId: 'forged', quantity: 100, price: 1 }],
    });
    expect(preview.total).toBe(200);
    const stored = await testPrisma.confirmation.findUnique({ where: { id: preview.confirmationId } });
    expect(stored?.total).toBe(200);
    expect(JSON.parse(stored!.cartSnapshot).items).toEqual([
      { dishId: regularDishId, dishName: 'Regular Dish', quantity: 1, unitPrice: 200 },
    ]);
  });

  it('rejects pending placement and returns a structured error', async () => {
    const preview = await createPreview();
    const response = await place(preview.confirmationId);
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: 'INVALID_CONFIRMATION' });
  });

  it('allows authenticated approval and placement', async () => {
    const preview = await createPreview();
    const approval = await approve(preview.confirmationId);
    expect(approval.statusCode).toBe(200);
    expect(approval.json()).toMatchObject({ status: 'APPROVED', requiresSecondApproval: false });
    const placed = await place(preview.confirmationId);
    expect(placed.statusCode).toBe(201);
    expect(placed.json()).toMatchObject({ total: 200, status: 'PLACED' });
  });

  it('requires a Bearer token and rejects another user approval or use', async () => {
    const preview = await createPreview();
    const missingToken = await app.inject({
      method: 'POST', url: `/api/orders/${preview.confirmationId}/approve`, payload: { stage: 'INITIAL' },
    });
    expect(missingToken.statusCode).toBe(401);

    const otherUser = await createTestUserWithProfile({ email: `other-${Date.now()}@test.com`, diet: 'VEG' });
    const otherToken = await getValidAccessToken(otherUser.id, otherUser.email);
    const approval = await approve(preview.confirmationId, 'INITIAL', otherToken);
    expect(approval.statusCode).toBe(403);
    const placement = await place(preview.confirmationId, otherToken);
    expect(placement.statusCode).toBe(403);
  });

  it('rejects expired approval and placement', async () => {
    const preview = await createPreview();
    await testPrisma.confirmation.update({
      where: { id: preview.confirmationId }, data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const approval = await approve(preview.confirmationId);
    expect(approval.statusCode).toBe(409);
    expect(approval.json()).toMatchObject({ code: 'CONFIRMATION_EXPIRED' });
  });

  it('rejects a changed quantity and rolls back confirmation consumption', async () => {
    const preview = await createPreview();
    await approve(preview.confirmationId);
    const cart = await testPrisma.cart.findFirst({ where: { userId: user.id } });
    await testPrisma.cartItem.updateMany({ where: { cartId: cart!.id }, data: { quantity: 2 } });
    const response = await place(preview.confirmationId);
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: 'INVALID_CONFIRMATION' });
    expect((await testPrisma.confirmation.findUnique({ where: { id: preview.confirmationId } }))?.status).toBe('APPROVED');
    expect(await testPrisma.order.count()).toBe(0);
  });

  it.each(['price', 'restaurant', 'address', 'total'] as const)('rejects a changed %s after approval', async (change) => {
    const preview = await createPreview();
    await approve(preview.confirmationId);
    const cart = await testPrisma.cart.findFirst({ where: { userId: user.id } });
    if (change === 'price') {
      await testPrisma.dish.update({ where: { id: regularDishId }, data: { price: 201 } });
    } else if (change === 'restaurant') {
      await testPrisma.cart.update({ where: { id: cart!.id }, data: { restaurantId: secondRestaurantId } });
    } else if (change === 'address') {
      await testPrisma.profile.update({ where: { userId: user.id }, data: { address: 'Changed Delivery Address' } });
    } else {
      await testPrisma.confirmation.update({ where: { id: preview.confirmationId }, data: { total: 201 } });
    }
    const response = await place(preview.confirmationId);
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe(change === 'restaurant' ? 'WRONG_RESTAURANT' : 'INVALID_CONFIRMATION');
  });

  it('rejects reuse after one successful placement', async () => {
    const preview = await createPreview();
    await approve(preview.confirmationId);
    expect((await place(preview.confirmationId)).statusCode).toBe(201);
    expect((await place(preview.confirmationId)).statusCode).toBe(409);
    expect(await testPrisma.order.count()).toBe(1);
  });

  it('creates exactly one order under concurrent placement', async () => {
    const preview = await createPreview();
    await approve(preview.confirmationId);
    const results = await Promise.all([place(preview.confirmationId), place(preview.confirmationId)]);
    expect(results.filter((result) => result.statusCode === 201)).toHaveLength(1);
    expect(await testPrisma.order.count()).toBe(1);
  });

  it('requires a separate second human approval for orders above ₹2,000', async () => {
    const preview = await createPreview(expensiveDishId);
    expect(preview.requiresReconfirmation).toBe(true);
    const initial = await approve(preview.confirmationId);
    expect(initial.json()).toMatchObject({ status: 'PENDING', requiresSecondApproval: true });

    const spoofed = await place(preview.confirmationId, token, { reconfirmed: true });
    expect(spoofed.statusCode).toBe(409);
    expect(spoofed.json().code).toBe('INVALID_CONFIRMATION');

    const second = await approve(preview.confirmationId, 'HIGH_VALUE');
    expect(second.json()).toMatchObject({ status: 'APPROVED', requiresSecondApproval: false });
    expect((await place(preview.confirmationId)).statusCode).toBe(201);
  });
});
