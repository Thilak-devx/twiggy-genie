/**
 * Main Fastify Application
 * Registers all routes and plugins
 */

import Fastify from 'fastify';
import { authRoutes } from './auth/routes';
import { cartRoutes } from './carts/routes';
import { orderRoutes } from './orders/routes';
import { restaurantRoutes } from './restaurants/routes';
import { Errors, isAppError } from './common/errors';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import { startLifecycleSimulator, stopLifecycleSimulator } from './simulator/lifecycle';
import { registerMcpRoutes } from './mcp/server';
import { agentRoutes } from './agent/routes';
import { getJwtSecretText, validateProductionEnvironment } from './common/config';
import { assertDatabaseSchemaReady } from './common/readiness';
import { registerPublicAuthRateLimit } from './common/rateLimit';

export async function buildApp() {
  validateProductionEnvironment();
  const trustedProxies = process.env.TRUST_PROXY
    ?.split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  const app = Fastify({
    trustProxy: trustedProxies?.length ? trustedProxies : false,
    logger: {
      level: process.env.NODE_ENV === 'production' ? 'info' : 'debug',
    },
  });

  // Register plugins
  await app.register(cookie, {
    secret: getJwtSecretText(),
    parseOptions: {},
  });

  await app.register(cors, {
    origin: process.env.CORS_ORIGIN || 'http://localhost:5173',
    credentials: true,
  });

  await registerPublicAuthRateLimit(app);

  // Global error handler
  app.setErrorHandler((error: Error, request, reply) => {
    // Log error
    request.log.error(error, 'Request error');

    // Handle known AppErrors
    if (isAppError(error)) {
      return reply.code(error.statusCode).send(error.toJSON());
    }

    // Handle Zod validation errors
    if (error.name === 'ZodError') {
      const zodError = error as import('zod').ZodError;
      const messages = zodError.errors.map(e => `${e.path.join('.')}: ${e.message}`).join('; ');
      return reply.code(400).send({
        code: 'VALIDATION_ERROR',
        message: messages,
      });
    }

    // Handle Prisma errors
    if (error.name === 'PrismaClientKnownRequestError') {
      // P2002: Unique constraint violation
      if ((error as any).code === 'P2002') {
        return reply.code(409).send({
          code: 'VALIDATION_ERROR',
          message: 'Resource already exists',
        });
      }
      // P2003: Foreign key constraint violation
      if ((error as any).code === 'P2003') {
        return reply.code(409).send({
          code: 'VALIDATION_ERROR',
          message: 'Referenced resource does not exist',
        });
      }
    }

    // Default internal error
    return reply.code(500).send({
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
    });
  });

  // Health check
  app.get('/health', async () => ({ status: 'ok', timestamp: new Date().toISOString() }));
  app.get('/ready', async (_request, reply) => {
    try {
      await assertDatabaseSchemaReady();
      return { status: 'ready' };
    } catch {
      return reply.code(503).send({ status: 'not_ready' });
    }
  });

  // Start lifecycle simulator
  if (process.env.NODE_ENV !== 'test') {
    startLifecycleSimulator();
    console.log('[App] Lifecycle simulator started');
  }

  // Register routes
  await app.register(authRoutes, { prefix: '/api' });
  await app.register(restaurantRoutes, { prefix: '/api' });
  await app.register(cartRoutes, { prefix: '/api' });
  await app.register(orderRoutes, { prefix: '/api' });

  // Register MCP routes (no prefix - exact /mcp endpoint)
  await registerMcpRoutes(app);

  // Register agent routes (SSE streaming for Genie chat)
  await app.register(agentRoutes, { prefix: '/api/agent' });

  // Stop the in-process simulator when this Fastify instance is closed.
  app.addHook('onClose', async () => {
    await stopLifecycleSimulator();
  });

  return app;
}
