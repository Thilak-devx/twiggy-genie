/**
 * Authenticated agent routes with SSE streaming and complete-turn persistence.
 */

import { FastifyInstance, FastifyReply } from 'fastify';
import { verifyAccessToken } from '../auth/service';
import { AgentEvent, AgentPreviousTurn, processAgentMessage } from './service';
import { prisma } from '../common/prisma';

export interface AgentRouteOptions {
  processMessage?: typeof processAgentMessage;
}

async function persistCompletedAssistantEvents(conversationId: string, events: AgentEvent[]) {
  const completedResultIds = new Set(
    events.filter((event) => event.type === 'tool_result' && event.toolCallId).map((event) => event.toolCallId),
  );
  const toolCalls = events
    .filter((event) => event.type === 'tool_call' && event.toolCallId && completedResultIds.has(event.toolCallId))
    .map((event) => ({ id: event.toolCallId, name: event.toolName, input: event.toolInput }));
  const toolResults = events.filter((event) => event.type === 'tool_result' && event.toolCallId);
  const responses = events.filter((event) => event.type === 'response' && event.content);
  const errors = events.filter((event) => event.type === 'error' && event.content);

  await prisma.$transaction(async (tx) => {
    const latestTurn = await tx.conversationTurn.findFirst({
      where: { conversationId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { createdAt: true },
    });
    let nextTimestamp = Math.max(Date.now(), (latestTurn?.createdAt.getTime() ?? 0) + 1);
    const nextCreatedAt = () => new Date(nextTimestamp++);

    if (toolCalls.length > 0) {
      await tx.conversationTurn.create({
        data: {
          conversationId,
          role: 'assistant',
          content: '',
          toolCalls: JSON.stringify(toolCalls),
          createdAt: nextCreatedAt(),
        },
      });
    }
    for (const event of toolResults) {
      await tx.conversationTurn.create({
        data: {
          conversationId,
          role: 'tool',
          content: JSON.stringify(event.toolOutput),
          toolCalls: JSON.stringify([{
            id: event.toolCallId,
            name: event.toolName,
            output: event.toolOutput,
          }]),
          createdAt: nextCreatedAt(),
        },
      });
    }
    for (const event of responses) {
      await tx.conversationTurn.create({
        data: {
          conversationId,
          role: 'assistant',
          content: event.content!,
          toolCalls: JSON.stringify([]),
          createdAt: nextCreatedAt(),
        },
      });
    }
    for (const event of errors) {
      await tx.conversationTurn.create({
        data: {
          conversationId,
          role: 'assistant',
          content: `Error: ${event.content}`,
          toolCalls: JSON.stringify([]),
          createdAt: nextCreatedAt(),
        },
      });
    }
    await tx.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } });
  });
}

function writeEvent(reply: FastifyReply, event: AgentEvent): void {
  if (!reply.raw.destroyed && !reply.raw.writableEnded) {
    reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
  }
}

export async function agentRoutes(app: FastifyInstance, options: AgentRouteOptions = {}) {
  const runAgentMessage = options.processMessage ?? processAgentMessage;
  // The app registers this plugin at /api/agent, so this endpoint is /api/agent/stream.
  app.post('/stream', async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      return reply.code(401).send({ code: 'UNAUTHORIZED', message: 'Authorization header required' });
    }

    const token = authHeader.slice(7);
    const payload = await verifyAccessToken(token);
    const userId = payload.userId;
    const body = request.body as { message?: unknown; conversationId?: unknown };
    if (typeof body?.message !== 'string' || !body.message.trim()) {
      return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'Message is required' });
    }
    if (body.conversationId !== undefined && typeof body.conversationId !== 'string') {
      return reply.code(400).send({ code: 'VALIDATION_ERROR', message: 'conversationId must be a string' });
    }
    const message = body.message;

    let convId = body.conversationId;
    if (convId) {
      const existing = await prisma.conversation.findFirst({ where: { id: convId, userId }, select: { id: true } });
      if (!existing) return reply.code(404).send({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation not found' });
    } else {
      const conversation = await prisma.conversation.create({
        data: { userId, title: message.length > 50 ? message.slice(0, 47) + '...' : message },
      });
      convId = conversation.id;
    }

    // Load history before inserting the current request so the current user text
    // is appended to the model request exactly once.
    const previousTurns = await prisma.conversationTurn.findMany({
      where: { conversationId: convId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { role: true, content: true, toolCalls: true, createdAt: true },
    }) as AgentPreviousTurn[];
    const latestPreviousTimestamp = previousTurns.reduce((latest, turn) => {
      const timestamp = turn.createdAt?.getTime() ?? 0;
      return Math.max(latest, timestamp);
    }, 0);
    await prisma.conversationTurn.create({
      data: {
        conversationId: convId,
        role: 'user',
        content: message,
        toolCalls: JSON.stringify([]),
        createdAt: new Date(Math.max(Date.now(), latestPreviousTimestamp + 1)),
      },
    });

    const fastifyHeaders: import('node:http').OutgoingHttpHeaders = {};
    for (const [name, value] of Object.entries(reply.getHeaders())) {
      if (value !== undefined) fastifyHeaders[name] = value;
    }

    reply.hijack();
    reply.raw.writeHead(200, {
      ...fastifyHeaders,
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    const controller = new AbortController();
    const abortIfDisconnected = () => {
      if (!reply.raw.writableEnded) controller.abort();
    };
    request.raw.once('aborted', abortIfDisconnected);
    reply.raw.once('close', abortIfDisconnected);

    const events: AgentEvent[] = [];
    try {
      const generator = await runAgentMessage(userId, token, message, convId, previousTurns, {
        signal: controller.signal,
      });
      for await (const event of generator) {
        if (controller.signal.aborted) break;
        events.push(event);
        writeEvent(reply, event);
      }

      if (!controller.signal.aborted && !request.raw.aborted) {
        await persistCompletedAssistantEvents(convId, events);
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        const event = { type: 'error', content: err instanceof Error ? err.message : 'Stream failed' } as AgentEvent;
        events.push(event);
        writeEvent(reply, event);
        await persistCompletedAssistantEvents(convId, events);
      }
    } finally {
      request.raw.off('aborted', abortIfDisconnected);
      reply.raw.off('close', abortIfDisconnected);
      if (!reply.raw.destroyed && !reply.raw.writableEnded) reply.raw.end();
    }
  });

  app.get('/conversations', async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      return reply.code(401).send({ code: 'UNAUTHORIZED', message: 'Authorization header required' });
    }
    const payload = await verifyAccessToken(authHeader.slice(7));
    const conversations = await prisma.conversation.findMany({
      where: { userId: payload.userId },
      orderBy: { updatedAt: 'desc' },
      select: { id: true, title: true, createdAt: true, updatedAt: true, _count: { select: { turns: true } } },
    });
    return reply.send({ conversations });
  });

  app.get('/conversations/:id', async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      return reply.code(401).send({ code: 'UNAUTHORIZED', message: 'Authorization header required' });
    }
    const payload = await verifyAccessToken(authHeader.slice(7));
    const { id } = request.params as { id: string };
    const conversation = await prisma.conversation.findFirst({
      where: { id, userId: payload.userId },
      include: { turns: { orderBy: { createdAt: 'asc' } } },
    });
    if (!conversation) return reply.code(404).send({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation not found' });
    return reply.send(conversation);
  });

  app.post('/conversations', async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      return reply.code(401).send({ code: 'UNAUTHORIZED', message: 'Authorization header required' });
    }
    const payload = await verifyAccessToken(authHeader.slice(7));
    const { title } = request.body as { title?: string };
    const conversation = await prisma.conversation.create({
      data: { userId: payload.userId, title: title || 'New Conversation' },
    });
    return reply.code(201).send(conversation);
  });
}
