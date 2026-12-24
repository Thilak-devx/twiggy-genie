/**
 * Agent Routes for Phase 4
 * Handles SSE streaming for MCP tool orchestration
 */

import { FastifyInstance } from 'fastify';
import { verifyAccessToken } from '../auth/service';
import { processAgentMessage } from './service';

export async function agentRoutes(app: FastifyInstance) {
  // POST /agent/stream - Stream agent responses via authenticated fetch
  app.post('/agent/stream', async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      return reply.code(401).send({ code: 'UNAUTHORIZED', message: 'Authorization header required' });
    }

    const token = authHeader.slice(7);
    const payload = await verifyAccessToken(token);
    const userId = payload.userId;

    const body = request.body as { message?: string; conversationId?: string };
    const message = body.message;
    const conversationId = body.conversationId;

    if (!message) {
      return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Message is required' });
    }

    // Set up SSE response
    reply.header('Content-Type', 'text/event-stream');
    reply.header('Cache-Control', 'no-cache');
    reply.header('Connection', 'keep-alive');

    const send = (data: any) => {
      reply.raw.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    try {
      const generator = await processAgentMessage(userId, message, conversationId!);

      for await (const event of generator) {
        send(event);
        // Small delay to allow streaming to be visible
        await new Promise((resolve) => setTimeout(resolve, 50));
      }

      reply.raw.end();
    } catch (err: any) {
      send({ type: 'error', content: err.message || 'Stream failed' });
      reply.raw.end();
    }
  });

  // GET /agent/conversations - List user's conversations
  app.get('/agent/conversations', async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      return reply.code(401).send({ code: 'UNAUTHORIZED', message: 'Authorization header required' });
    }

    const token = authHeader.slice(7);
    const payload = await verifyAccessToken(token);

    // TODO: Implement conversation listing from database
    return reply.send({ conversations: [] });
  });

  // GET /agent/conversations/:id - Get specific conversation
  app.get('/agent/conversations/:id', async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      return reply.code(401).send({ code: 'UNAUTHORIZED', message: 'Authorization header required' });
    }

    const token = authHeader.slice(7);
    const payload = await verifyAccessToken(token);

    const { id } = request.params as { id?: string };

    // TODO: Implement conversation retrieval from database
    return reply.send({ conversationId: id, turns: [] });
  });
}
