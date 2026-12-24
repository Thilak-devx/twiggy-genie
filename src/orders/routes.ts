/**
 * Order Routes
 * POST /orders/preview - Preview order (creates confirmation)
 * POST /orders/place - Place order with confirmation
 * GET /orders/:orderId - Track order
 * POST /orders/:orderId/cancel - Cancel order
 */

import { FastifyInstance } from 'fastify';
import { approveConfirmation, previewOrder, placeOrder, trackOrder, cancelOrder } from './service';
import { ApproveConfirmationSchema, PreviewOrderSchema, PlaceOrderSchema } from '../common/validation';
import { validate } from '../common/validation';
import { Errors } from '../common/errors';
import { verifyAccessToken } from '../auth/service';

export async function orderRoutes(app: FastifyInstance) {
  // Auth middleware
  app.addHook('preHandler', async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      throw Errors.unauthorized('Authorization header required');
    }
    request.user = { token: authHeader.slice(7) };
  });

  // Preview order
  app.post('/orders/preview', async (request, reply) => {
    const token = request.user!.token;
    const payload = await verifyAccessToken(token);
    const input = validate(PreviewOrderSchema, request.body);
    const result = await previewOrder(payload.userId, input);
    return reply.send(result);
  });

  // Human approval is a separate authenticated HTTP action and is not an MCP tool.
  app.post('/orders/:confirmationId/approve', async (request, reply) => {
    const token = request.user!.token;
    const payload = await verifyAccessToken(token);
    const { confirmationId } = request.params as { confirmationId: string };
    const input = validate(ApproveConfirmationSchema, request.body);
    const result = await approveConfirmation(payload.userId, confirmationId, input);
    return reply.send(result);
  });

  // Place order
  app.post('/orders/place', async (request, reply) => {
    const token = request.user!.token;
    const payload = await verifyAccessToken(token);
    const input = validate(PlaceOrderSchema, request.body);
    const result = await placeOrder(payload.userId, input);
    return reply.code(201).send(result);
  });

  // Track order
  app.get('/orders/:orderId', async (request, reply) => {
    const token = request.user!.token;
    const payload = await verifyAccessToken(token);
    const { orderId } = request.params as { orderId: string };
    const result = await trackOrder(payload.userId, orderId);
    return reply.send(result);
  });

  // Cancel order
  app.post('/orders/:orderId/cancel', async (request, reply) => {
    const token = request.user!.token;
    const payload = await verifyAccessToken(token);
    const { orderId } = request.params as { orderId: string };
    const result = await cancelOrder(payload.userId, orderId);
    return reply.send(result);
  });
}

declare module 'fastify' {
  interface FastifyRequest {
    user?: { token: string };
  }
}
