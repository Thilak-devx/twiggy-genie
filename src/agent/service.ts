/**
 * Agent Service for Phase 4
 * Handles MCP tool orchestration and conversation streaming
 * All business logic is delegated to existing commerce services
 * Guardrails are enforced by backend services, not by the agent
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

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
  toolInput?: unknown;
  toolOutput?: unknown;
  requiresConfirmation?: boolean;
  confirmationId?: string;
}

// MCP client for internal tool calls
const MCP_CLIENT_URL = 'http://localhost:3000/mcp';

let mcpClient: Client | null = null;
let mcpTransport: StreamableHTTPClientTransport | null = null;

async function getMcpClient(userToken: string): Promise<Client> {
  if (mcpClient && mcpTransport) {
    return mcpClient;
  }

  mcpTransport = new StreamableHTTPClientTransport(new URL(MCP_CLIENT_URL), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${userToken}`,
      },
    },
  });

  mcpClient = new Client({
    name: 'twiggy-genie-agent',
    version: '1.0.0',
  });

  await mcpClient.connect(mcpTransport);
  return mcpClient;
}

// Tool definitions for the agent
const AGENT_TOOLS = [
  {
    name: 'search_restaurants',
    description: 'Search restaurants with optional filters (city, cuisine, price_band, is_open, limit, offset)',
    inputSchema: {
      type: 'object',
      properties: {
        city: { type: 'string' },
        cuisine: { type: 'string' },
        price_band: { type: 'integer', minimum: 1, maximum: 3 },
        is_open: { type: 'boolean' },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_menu',
    description: 'Get menu for a restaurant',
    inputSchema: {
      type: 'object',
      properties: {
        restaurant_id: { type: 'string', pattern: '^R\\d{3}$' },
      },
      required: ['restaurant_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'add_to_cart',
    description: 'Add a dish to the cart',
    inputSchema: {
      type: 'object',
      properties: {
        dish_id: { type: 'string', pattern: '^D\\d{4}$' },
        quantity: { type: 'integer', minimum: 1, maximum: 100 },
      },
      required: ['dish_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'view_cart',
    description: 'View current cart contents',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'preview_order',
    description: 'Preview order and create confirmation',
    inputSchema: {
      type: 'object',
      properties: {
        budget: { type: 'integer', minimum: 1, maximum: 100000 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'place_order',
    description: 'Place order using confirmation',
    inputSchema: {
      type: 'object',
      properties: {
        confirmation_id: { type: 'string', format: 'uuid' },
        reconfirmed: { type: 'boolean' },
      },
      required: ['confirmation_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'track_order',
    description: 'Track order status',
    inputSchema: {
      type: 'object',
      properties: {
        order_id: { type: 'string', format: 'uuid' },
      },
      required: ['order_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'cancel_order',
    description: 'Cancel an order',
    inputSchema: {
      type: 'object',
      properties: {
        order_id: { type: 'string', format: 'uuid' },
      },
      required: ['order_id'],
      additionalProperties: false,
    },
  },
];

// Deterministic tool router - maps intent patterns to MCP tools
// This is used when no AI provider is configured
function routeIntent(message: string): {
  tool: string;
  args: any;
  confidence: number;
} | null {
  const msg = message.toLowerCase().trim();

  // Search restaurants
  const cityMatch = msg.match(/(?:in|at|near)\s+([a-zA-Z\s]+?)(?:\s|$|,|\.)/);
  const cuisineMatch = msg.match(/(south indian|north indian|chinese|street food|desserts|healthy|seafood|biryani)/i);

  if ((msg.includes('search') || msg.includes('find') || msg.includes('restaurant')) && cityMatch) {
    return {
      tool: 'search_restaurants',
      args: {
        city: cityMatch[1].trim(),
        cuisine: cuisineMatch ? cuisineMatch[1] : undefined,
        limit: 5,
      },
      confidence: 0.8,
    };
  }

  // Add to cart
  if (msg.includes('add') || msg.includes('order') || msg.includes('get')) {
    return {
      tool: 'add_to_cart',
      args: { dish_id: 'D0001', quantity: 1 },
      confidence: 0.4,
    };
  }

  // View cart
  if (msg.includes('cart') || msg.includes('my order')) {
    return {
      tool: 'view_cart',
      args: {},
      confidence: 0.7,
    };
  }

  // Preview order
  if (msg.includes('preview') || msg.includes('checkout')) {
    return {
      tool: 'preview_order',
      args: {},
      confidence: 0.8,
    };
  }

  // Place order
  if (msg.includes('place order') || msg.includes('confirm order') || msg.includes('buy now')) {
    return {
      tool: 'place_order',
      args: { confirmation_id: '' },
      confidence: 0.6,
    };
  }

  // Track order
  if (msg.includes('track') || msg.includes('order status')) {
    return {
      tool: 'track_order',
      args: { order_id: '' },
      confidence: 0.5,
    };
  }

  // Cancel order
  if (msg.includes('cancel')) {
    return {
      tool: 'cancel_order',
      args: { order_id: '' },
      confidence: 0.5,
    };
  }

  return null;
}

export async function processAgentMessage(
  userId: string,
  message: string,
  conversationId?: string,
): Promise<AsyncGenerator<AgentEvent, void, unknown>> {
  const client = await getMcpClient('');

  async function* agentGenerator(): AsyncGenerator<AgentEvent, void, unknown> {
    yield { type: 'thinking', content: 'Processing your request...' };

    // Route the intent
    const routed = routeIntent(message);

    if (!routed) {
      yield {
        type: 'response',
        content: "I'm not sure how to help with that. You can ask me to search for restaurants, view menus, add items to your cart, preview your order, or place an order.",
      };
      return;
    }

    yield {
      type: 'tool_call',
      toolName: routed.tool,
      content: `Calling ${routed.tool}...`,
      toolInput: routed.args,
    };

    try {
      // Call the MCP tool
      const result = await client.callTool({
        name: routed.tool,
        arguments: routed.args,
      });

      const content = result.content as Array<{ text: string }> | undefined;
      const resultText = content?.[0]?.text || JSON.stringify(result.content);
      const parsed = JSON.parse(resultText);

      yield {
        type: 'tool_result',
        toolName: routed.tool,
        toolInput: routed.args,
        toolOutput: content?.[0]?.text ? JSON.parse(content[0].text) : result.content,
      };

      if (routed.tool === 'search_restaurants') {
        yield {
          type: 'response',
          content: `Found ${parsed.total} restaurants in ${routed.args.city}. Here are some options:`,
          toolOutput: parsed,
        };
      } else if (routed.tool === 'get_menu') {
        yield {
          type: 'response',
          content: `Here's the menu for ${parsed.restaurant.name}:`,
          toolOutput: parsed,
        };
      } else if (routed.tool === 'add_to_cart') {
        yield {
          type: 'response',
          content: `Added to cart. Cart total: ₹${parsed.total}`,
          toolOutput: parsed,
        };
      } else if (routed.tool === 'view_cart') {
        yield {
          type: 'response',
          content: `Your cart has ${parsed.items.length} items totaling ₹${parsed.total}`,
          toolOutput: parsed,
        };
      } else if (routed.tool === 'preview_order') {
        yield {
          type: 'confirmation',
          toolName: 'preview_order',
          toolInput: routed.args,
          toolOutput: parsed,
          content: `Order preview: ₹${parsed.total}, ETA: ${parsed.eta_minutes} min. Confirm to place order.`,
          requiresConfirmation: parsed.requires_reconfirmation,
          confirmationId: parsed.confirmation_id,
        };
      } else if (routed.tool === 'place_order') {
        yield {
          type: 'response',
          content: `Order placed! Order ID: ${parsed.order_id}, Status: ${parsed.status}`,
          toolOutput: parsed,
        };
      } else if (routed.tool === 'track_order') {
        yield {
          type: 'response',
          content: `Order ${parsed.order_id} status: ${parsed.status}, ETA: ${parsed.eta_minutes} min`,
          toolOutput: parsed,
        };
      } else if (routed.tool === 'cancel_order') {
        yield {
          type: 'response',
          content: `Order ${parsed.order_id} has been cancelled.`,
          toolOutput: parsed,
        };
      }
    } catch (err: any) {
      yield {
        type: 'error',
        content: err.message || 'Tool call failed',
      };
    }
  }

  return agentGenerator();
}

export { AGENT_TOOLS };
