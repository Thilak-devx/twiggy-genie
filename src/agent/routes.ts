/**
 * Agent Routes for Phase 4
 * Handles SSE streaming for MCP tool orchestration
 */

import { FastifyInstance } from 'fastify';
import { verifyAccessToken } from '../auth/service';
import { processAgentMessage } from './service';
import { prisma } from '../common/prisma';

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

    // Create conversation if not provided
    let convId = conversationId;
    if (!convId) {
      const conversation = await prisma.conversation.create({
        data: {
          userId,
          title: message.length > 50 ? message.slice(0, 47) + '...' : message,
        },
      });
      convId = conversation.id;
    }

    // Save user turn
    await prisma.conversationTurn.create({
      data: {
        conversationId: convId,
        role: 'user',
        content: message,
        toolCalls: JSON.stringify([]),
      },
    });

    // Set up SSE response
    reply.header('Content-Type', 'text/event-stream');
    reply.header('Cache-Control', 'no-cache');
    reply.header('Connection', 'keep-alive');

    const send = (data: any) => {
      reply.raw.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    try {
      const generator = await processAgentMessage(userId, token, message, convId);

      for await (const event of generator) {
        send(event);

        // Persist assistant turns
        if (event.type === 'response' && event.content) {
          await prisma.conversationTurn.create({
            data: {
              conversationId: convId,
              role: 'assistant',
              content: event.content,
              toolCalls: JSON.stringify([]),
            },
          });
        } else if (event.type === 'tool_call') {
          await prisma.conversationTurn.create({
            data: {
              conversationId: convId,
              role: 'assistant',
              content: `Calling ${event.toolName}...`,
              toolCalls: JSON.stringify([{ name: event.toolName, input: event.toolInput }]),
            },
          });
        } else if (event.type === 'tool_result') {
          await prisma.conversationTurn.create({
            data: {
              conversationId: convId,
              role: 'assistant',
              content: `Tool result: ${event.toolName}`,
              toolCalls: JSON.stringify([{ name: event.toolName, output: event.toolOutput }]),
            },
          });
        }

        // Small delay to allow streaming to be visible
        await new Promise((resolve) => setTimeout(resolve, 50));
      }

      // Update conversation timestamp
      await prisma.conversation.update({
        where: { id: convId },
        data: { updatedAt: new Date() },
      });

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

    const conversations = await prisma.conversation.findMany({
      where: { userId: payload.userId },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        title: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: { turns: true },
        },
      },
    });

    return reply.send({ conversations });
  });

  // GET /agent/conversations/:id - Get specific conversation with turns
  app.get('/agent/conversations/:id', async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      return reply.code(401).send({ code: 'UNAUTHORIZED', message: 'Authorization header required' });
    }

    const token = authHeader.slice(7);
    const payload = await verifyAccessToken(token);

    const { id } = request.params as { id: string };

    const conversation = await prisma.conversation.findFirst({
      where: { id, userId: payload.userId },
      include: {
        turns: {
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!conversation) {
      return reply.code(404).send({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation not found' });
    }

    return reply.send(conversation);
  });

  // POST /agent/conversations - Create a new conversation
  app.post('/agent/conversations', async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      return reply.code(401).send({ code: 'UNAUTHORIZED', message: 'Authorization header required' });
    }

    const token = authHeader.slice(7);
    const payload = await verifyAccessToken(token);

    const { title } = request.body as { title?: string };

    const conversation = await prisma.conversation.create({
      data: {
        userId: payload.userId,
        title: title || 'New Conversation',
      },
    });

    return reply.code(201).send(conversation);
  });
}
