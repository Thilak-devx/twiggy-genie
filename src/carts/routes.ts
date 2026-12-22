/**
 * Cart Routes
 * GET /cart - Get active cart
 * POST /cart/items - Add item to cart
 * PATCH /cart/items/:dishId - Update item quantity
 * DELETE /cart/items/:dishId - Remove item from cart
 * DELETE /cart - Clear cart
 */

import { FastifyInstance } from 'fastify';
import { getOrCreateActiveCart, getCart, addToCart, updateCartItem, removeFromCart, clearCart } from './service';
import { AddToCartSchema, UpdateCartItemSchema } from '../common/validation';
import { validate } from '../common/validation';
import { Errors } from '../common/errors';

export async function cartRoutes(app: FastifyInstance) {
  // Auth middleware for all cart routes
  app.addHook('preHandler', async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      throw Errors.unauthorized('Authorization header required');
    }
    request.user = { token: authHeader.slice(7) };
  });

  // Get active cart
  app.get('/cart', async (request, reply) => {
    const token = request.user.token;
    const { verifyAccessToken } = await import('../auth/service');
    const payload = await verifyAccessToken(token);
    const cart = await getOrCreateActiveCart(payload.userId);
    return reply.send({ cart });
  });

  // Add item to cart
  app.post('/cart/items', async (request, reply) => {
    const token = request.user.token;
    const { verifyAccessToken } = await import('../auth/service');
    const payload = await verifyAccessToken(token);
    const input = validate(AddToCartSchema, request.body);
    const cart = await addToCart(payload.userId, input);
    return reply.code(201).send({ cart });
  });

  // Update item quantity
  app.patch('/cart/items/:dishId', async (request, reply) => {
    const token = request.user.token;
    const { verifyAccessToken } = await import('../auth/service');
    const payload = await verifyAccessToken(token);
    const { dishId } = request.params as { dishId: string };
    const input = validate(UpdateCartItemSchema, { ...request.body, dishId });
    const cart = await updateCartItem(payload.userId, input);
    return reply.send({ cart });
  });

  // Remove item from cart
  app.delete('/cart/items/:dishId', async (request, reply) => {
    const token = request.user.token;
    const { verifyAccessToken } = await import('../auth/service');
    const payload = await verifyAccessToken(token);
    const { dishId } = request.params as { dishId: string };
    const cart = await removeFromCart(payload.userId, dishId);
    return reply.send({ cart });
  });

  // Clear cart
  app.delete('/cart', async (request, reply) => {
    const token = request.user.token;
    const { verifyAccessToken } = await import('../auth/service');
    const payload = await verifyAccessToken(token);
    const cart = await clearCart(payload.userId);
    return reply.send({ cart });
  });
}

// Extend FastifyRequest to include user
declare module 'fastify' {
  interface FastifyRequest {
    user?: { token: string };
  }
}