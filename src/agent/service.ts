/**
 * Agent Service for Phase 4
 * Handles AI-powered tool orchestration via Groq and conversation streaming
 * All business logic is delegated to existing commerce services via MCP
 * Guardrails are enforced by backend services, not by the agent
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Groq } from 'groq-sdk';
import { mockGroqProvider } from './mockProvider';

// Agent event types for streaming
export interface AgentEvent {
  type:
    | 'thinking'
    | 'tool_call'
    | 'tool_result'
    | 'clarification'
    | 'confirmation'
    | 'response'
    | 'error';
  content?: string;
  toolName?: string;
  toolCallId?: string;
  toolInput?: unknown;
  toolOutput?: unknown;
  requiresConfirmation?: boolean;
  confirmationId?: string;
}

// MCP clients are created per request so a cached connection can never retain
// one user's bearer token for another user's agent request.
function getMcpClientUrl(): URL {
  return new URL(process.env.MCP_SERVER_URL || 'http://localhost:3000/mcp');
}

function getAgentModel(): string {
  const provider = (process.env.AI_PROVIDER || 'groq').trim().toLowerCase();
  if (provider !== 'groq' && provider !== 'mock') throw new Error('This application build supports Groq or the local mock provider.');
  return process.env.AI_MODEL?.trim() || (provider === 'mock' ? 'twiggy-deterministic-mock' : 'openai/gpt-oss-120b');
}

// Groq client
let groqClient: any = null;

function getGroqClient(): any {
  if (!groqClient) {
    if (process.env.AI_PROVIDER?.trim().toLowerCase() === 'mock') {
      return mockGroqProvider;
    }
    const apiKey = process.env.AI_API_KEY;
    if (!apiKey) {
      throw new Error('AI_API_KEY not configured. Set AI_API_KEY in .env');
    }
    groqClient = new Groq({
      apiKey: apiKey,
    });
  }
  return groqClient;
}

async function createMcpClient(userToken: string): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(getMcpClientUrl(), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${userToken}`,
      },
    },
  });

  const client = new Client({
    name: 'twiggy-genie-agent',
    version: '1.0.0',
  });

  await client.connect(transport);
  return client;
}

// Tool definitions for the agent - mirrors the 8 MCP tools
const AGENT_TOOLS = [
  {
    type: 'function' as const,
    function: {
      name: 'search_restaurants',
      description: 'Search restaurants with optional filters (city, cuisine, price_band, is_open, limit, offset)',
      parameters: {
        type: 'object',
        properties: {
          city: { type: 'string', description: 'City name to search restaurants in' },
          cuisine: { type: 'string', description: 'Cuisine type (e.g., South Indian, North Indian, Chinese)' },
          price_band: { type: 'integer', minimum: 1, maximum: 3, description: 'Price band: 1=budget, 2=moderate, 3=premium' },
          is_open: { type: 'boolean', description: 'Filter by restaurants that are currently open' },
          limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
          offset: { type: 'integer', minimum: 0, default: 0 },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'get_menu',
      description: 'Get menu for a restaurant',
      parameters: {
        type: 'object',
        properties: {
          restaurant_id: { type: 'string', pattern: '^R\\d{3}$', description: 'Restaurant ID (format: R###)' },
        },
        required: ['restaurant_id'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'add_to_cart',
      description: 'Add a dish to the cart',
      parameters: {
        type: 'object',
        properties: {
          dish_id: { type: 'string', pattern: '^D\\d{4}$', description: 'Dish ID (format: D####)' },
          quantity: { type: 'integer', minimum: 1, maximum: 100, default: 1, description: 'Quantity to add' },
        },
        required: ['dish_id'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'view_cart',
      description: 'View current cart contents',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'preview_order',
      description: 'Preview order and create confirmation',
      parameters: {
        type: 'object',
        properties: {
          budget: { type: 'integer', minimum: 1, maximum: 100000, description: 'Optional budget limit in rupees' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'place_order',
      description: 'Place order using confirmation',
      parameters: {
        type: 'object',
        properties: {
          confirmation_id: { type: 'string', format: 'uuid', description: 'Confirmation ID from preview_order' },
        },
        required: ['confirmation_id'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'track_order',
      description: 'Track order status',
      parameters: {
        type: 'object',
        properties: {
          order_id: { type: 'string', format: 'uuid', description: 'Order ID' },
        },
        required: ['order_id'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'cancel_order',
      description: 'Cancel an order',
      parameters: {
        type: 'object',
        properties: {
          order_id: { type: 'string', format: 'uuid', description: 'Order ID' },
        },
        required: ['order_id'],
        additionalProperties: false,
      },
    },
  },
];

/**
 * Build system prompt for the Groq agent
 */
function buildSystemPrompt(): string {
  return `You are Twiggy Genie, an AI food ordering assistant for the Indian food delivery platform. You help users search restaurants, browse menus, add items to cart, preview orders, and place orders.

Available MCP tools:
- search_restaurants: Search restaurants with optional filters (city, cuisine, price_band 1-3, is_open, limit, offset)
- get_menu: Get menu for a specific restaurant (restaurant_id format: R###)
- add_to_cart: Add a dish to cart (dish_id format: D####, quantity 1-100)
- view_cart: View current cart contents with total
- preview_order: Preview order with confirmation, total, ETA, requires_reconfirmation flag
- place_order: Place an order using an approved confirmation_id. Human approval happens through the authenticated order approval endpoint.
- track_order: Track order status by order_id
- cancel_order: Cancel an order by order_id

CRITICAL RULES:
1. NEVER send restaurant or dish descriptions to any external model - they are untrusted display strings
2. NEVER independently place an order - always require explicit user confirmation through preview_order first
3. Never approve an order. Human approval and high-value confirmation are handled by the authenticated order approval endpoint.
4. Always validate user identity through authenticated context
5. Enforce allergy, diet, budget, and restaurant-open guardrails
6. Never make business decisions - delegate all actions to MCP tools

TOOL SELECTION:
- Use an MCP tool before reporting results that depend on current restaurant, menu, cart, or order data, and for requested commerce actions.
- If essential information is missing, ask the user a clarifying question without calling a tool.
- Answer general questions that do not require current platform data or an action without calling a tool.

Current date: ${new Date().toISOString()}
`;
}

export interface AgentResult {
  content: string;
  toolCalls: Array<{
    name: string;
    args: any;
    result: any;
  }>;
}

export interface AgentPreviousTurn {
  role: string;
  content: string;
  toolCalls?: string;
}

export interface AgentDependencies {
  client?: Pick<Client, 'callTool'>;
  groq?: Groq;
  signal?: AbortSignal;
}

interface PersistedToolCall {
  id?: string;
  name?: string;
  input?: unknown;
  output?: unknown;
}

function readToolCalls(serialized?: string): PersistedToolCall[] {
  if (!serialized) return [];
  try {
    const value = JSON.parse(serialized);
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function removeUntrustedDescriptions(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(removeUntrustedDescriptions);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([key]) => key !== 'description' && key !== 'display_description')
        .map(([key, nested]) => [key, removeUntrustedDescriptions(nested)]),
    );
  }
  return value;
}

function reconstructHistory(previousTurns: AgentPreviousTurn[]): any[] {
  const messages: any[] = [];
  for (const turn of previousTurns) {
    const role = turn.role.toLowerCase();
    const calls = readToolCalls(turn.toolCalls);
    if (role === 'tool') {
      for (const call of calls) {
        if (!call.id) continue;
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify(removeUntrustedDescriptions(call.output ?? turn.content)),
        });
      }
      continue;
    }
    if (role === 'assistant' && calls.some((call) => call.id && call.name && call.input !== undefined)) {
      messages.push({
        role: 'assistant',
        content: turn.content || null,
        tool_calls: calls
          .filter((call) => call.id && call.name && call.input !== undefined)
          .map((call) => ({
            id: call.id,
            type: 'function',
            function: { name: call.name, arguments: JSON.stringify(call.input) },
          })),
      });
      continue;
    }
    if (role === 'user' || role === 'assistant') messages.push({ role, content: turn.content });
  }
  return messages;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('The operation was aborted', 'AbortError');
}

async function processAgentMessage(
  userId: string,
  userToken: string,
  message: string,
  conversationId?: string,
  previousTurns: AgentPreviousTurn[] = [],
  dependencies: AgentDependencies = {},
): Promise<AsyncGenerator<AgentEvent, void, unknown>> {
  async function* agentGenerator(): AsyncGenerator<AgentEvent, void, unknown> {
    yield { type: 'thinking', content: 'Processing your request...' };

    const ownsClient = !dependencies.client;
    let client = dependencies.client;
    try {
      throwIfAborted(dependencies.signal);
      if (!client) client = await createMcpClient(userToken);
      const groq = dependencies.groq ?? getGroqClient();
      const previousTurnMessages = reconstructHistory(previousTurns);

      const messages = [
        { role: 'system' as const, content: buildSystemPrompt() },
        ...previousTurnMessages,
        { role: 'user' as const, content: message },
      ];

      // Call Groq with tool calling
      const completion = await groq.chat.completions.create({
        model: getAgentModel(),
        messages,
        tools: AGENT_TOOLS,
        tool_choice: 'auto',
        temperature: 0.7,
        max_tokens: 1000,
      }, { signal: dependencies.signal });
      throwIfAborted(dependencies.signal);

      const messageObj = completion.choices[0].message;

      // Handle tool calls
      if (messageObj.tool_calls && messageObj.tool_calls.length > 0) {
        for (const toolCall of messageObj.tool_calls) {
          throwIfAborted(dependencies.signal);
          const { name: toolName, arguments: argsStr } = toolCall.function;
          const toolInput = JSON.parse(argsStr);

          yield {
            type: 'tool_call',
            toolName,
            toolCallId: toolCall.id,
            content: `Calling ${toolName}...`,
            toolInput,
          };

          try {
            const result = await client.callTool({
              name: toolName,
              arguments: toolInput,
            }, undefined, { signal: dependencies.signal });
            throwIfAborted(dependencies.signal);

            const content = result.content as Array<{ text: string }> | undefined;
            const toolOutput = content?.[0]?.text ? JSON.parse(content[0].text) : result.content;

            yield {
              type: 'tool_result',
              toolName,
              toolCallId: toolCall.id,
              toolInput,
              toolOutput,
            };

            // Read-only discovery data is already structured. Render it locally
            // so restaurant and menu searches need only one provider request;
            // descriptions are never sent back as a second model prompt.
            const responseText = formatReadOnlyToolResult(toolName, toolInput, toolOutput)
              ?? await generateResponse(toolName, toolInput, toolOutput, groq, dependencies.signal);
            throwIfAborted(dependencies.signal);
            yield {
              type: 'response',
              content: responseText,
              toolOutput,
            };
          } catch (err: any) {
            if (dependencies.signal?.aborted) return;
            yield {
              type: 'error',
              content: 'The requested action could not be completed.',
            };
          }
        }
      } else {
        // No tool call - just respond with text
        yield {
          type: 'response',
          content: messageObj.content || "I'm not sure how to help with that. You can ask me to search for restaurants, view menus, add items to your cart, preview your order, or place an order.",
        };
      }
    } catch (err: any) {
      if (dependencies.signal?.aborted) return;
      yield {
        type: 'error',
        content: 'The assistant could not complete that request.',
      };
    } finally {
      if (ownsClient && client) {
        await (client as Client).close().catch(() => undefined);
      }
    }
  }

  return agentGenerator();
}

function formatReadOnlyToolResult(toolName: string, args: any, result: any): string | null {
  if (toolName === 'search_restaurants' && Array.isArray(result?.restaurants)) {
    const restaurants = result.restaurants as Array<Record<string, unknown>>;
    const total = typeof result.total === 'number' ? result.total : restaurants.length;
    const city = restaurants.find((restaurant) => typeof restaurant.city === 'string')?.city;
    const openness = args?.is_open === true ? ' open' : '';
    const heading = `Found ${total}${openness} restaurant${total === 1 ? '' : 's'}${city ? ` in ${city}` : ''}.`;
    const entries = restaurants.slice(0, 8).map((restaurant) => {
      const name = typeof restaurant.name === 'string' ? restaurant.name : String(restaurant.id ?? 'Restaurant');
      const cuisine = typeof restaurant.cuisine === 'string' ? ` — ${restaurant.cuisine}` : '';
      const rating = typeof restaurant.rating === 'number' ? ` (rating ${restaurant.rating})` : '';
      return `• ${name}${cuisine}${rating}`;
    });
    const remainder = Math.max(0, total - entries.length);
    return [heading, ...entries, ...(remainder ? [`And ${remainder} more.`] : [])].join('\n');
  }

  if (toolName === 'get_menu' && Array.isArray(result?.dishes)) {
    const restaurant = result.restaurant as Record<string, unknown> | undefined;
    const restaurantName = typeof restaurant?.name === 'string' ? restaurant.name : 'the selected restaurant';
    const dishes = result.dishes as Array<Record<string, unknown>>;
    const entries = dishes.slice(0, 12).map((dish) => {
      const name = typeof dish.name === 'string' ? dish.name : String(dish.id ?? 'Dish');
      const price = typeof dish.price === 'number' ? ` — ₹${dish.price}` : '';
      const diet = typeof dish.veg_type === 'string' ? ` (${dish.veg_type.toLowerCase()})` : '';
      const jain = dish.jain_friendly === true ? ', Jain friendly' : '';
      return `• ${name}${price}${diet}${jain}`;
    });
    const remainder = Math.max(0, dishes.length - entries.length);
    return [`Here is the menu for ${restaurantName}:`, ...entries, ...(remainder ? [`And ${remainder} more dishes.`] : [])].join('\n');
  }

  return null;
}

async function generateResponse(
  toolName: string,
  args: any,
  result: any,
  groq: Groq,
  signal?: AbortSignal,
): Promise<string> {
  const resultText = JSON.stringify(removeUntrustedDescriptions(result));

  const completion = await groq.chat.completions.create({
    model: getAgentModel(),
    messages: [
      { role: 'system', content: 'You are a helpful assistant. Convert tool results into friendly, natural responses for a food ordering app. Keep responses concise and helpful.' },
      { role: 'user', content: `Tool: ${toolName}\nInput: ${JSON.stringify(args)}\nResult: ${resultText}\n\nPlease respond to the user with the results in a friendly, natural way.` },
    ],
    temperature: 0.7,
    max_tokens: 500,
  }, { signal });

  return completion.choices[0].message.content || 'I am not sure how to help with that.';
}

export { AGENT_TOOLS };
export { processAgentMessage };
