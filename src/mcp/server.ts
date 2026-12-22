/**
 * MCP Server Implementation
 * Streamable HTTP transport at /mcp with Bearer authentication
 * 8 tools: search_restaurants, get_menu, add_to_cart, view_cart, preview_order, place_order, track_order, cancel_order
 */

import { FastifyInstance } from 'fastify';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolResult, ListToolsResult } from '@modelcontextprotocol/sdk/types.js';
import { ListToolsRequestSchema, ListToolsResultSchema, CallToolRequestSchema, CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { verifyAccessToken } from '../auth/service';
import { Errors, isAppError } from '../common/errors';
import { searchRestaurants, getMenu } from '../restaurants/service';
import { getOrCreateActiveCart, addToCart, updateCartItem, removeFromCart, clearCart, validateCartForOrder, getCart } from '../carts/service';
import { previewOrder, placeOrder, trackOrder, cancelOrder } from '../orders/service';
import { Errors as CommonErrors } from '../common/errors';

// ============================================
// Zod Schemas for Runtime Validation
// ============================================

// Search Restaurants
const SearchRestaurantsInputSchema = z.object({
  city: z.string().optional(),
  cuisine: z.string().optional(),
  price_band: z.number().int().min(1).max(3).optional(),
  is_open: z.boolean().optional(),
  limit: z.number().int().positive().max(100).default(20).optional(),
  offset: z.number().int().nonnegative().default(0).optional(),
});

// Get Menu
const GetMenuInputSchema = z.object({
  restaurant_id: z.string().regex(/^R\d{3}$/, 'Invalid restaurant ID format'),
});

// Add to Cart
const AddToCartInputSchema = z.object({
  dish_id: z.string().regex(/^D\d{4}$/, 'Invalid dish ID format'),
  quantity: z.number().int().positive().max(100).default(1),
});

// Place Order
const PlaceOrderInputSchema = z.object({
  confirmation_id: z.string().uuid('Invalid confirmation ID format'),
  reconfirmed: z.boolean().optional(),
});

// Track Order
const TrackOrderInputSchema = z.object({
  order_id: z.string().uuid('Invalid order ID format'),
});

// Cancel Order
const CancelOrderInputSchema = z.object({
  order_id: z.string().uuid('Invalid order ID format'),
});

// ============================================
// JSON Schema Definitions for MCP Tool Registration
// ============================================

const SearchRestaurantsJsonSchema = {
  type: 'object' as const,
  properties: {
    city: { type: 'string' as const },
    cuisine: { type: 'string' as const },
    price_band: { type: 'integer' as const, minimum: 1, maximum: 3 },
    is_open: { type: 'boolean' as const },
    limit: { type: 'integer' as const, minimum: 1, maximum: 100, default: 20 },
    offset: { type: 'integer' as const, minimum: 0, default: 0 },
  },
  additionalProperties: false,
};

const GetMenuJsonSchema = {
  type: 'object' as const,
  properties: {
    restaurant_id: { type: 'string' as const, pattern: '^R\\d{3}$' },
  },
  required: ['restaurant_id'],
  additionalProperties: false,
};

const AddToCartJsonSchema = {
  type: 'object' as const,
  properties: {
    dish_id: { type: 'string' as const, pattern: '^D\\d{4}$' },
    quantity: { type: 'integer' as const, minimum: 1, maximum: 100, default: 1 },
  },
  required: ['dish_id'],
  additionalProperties: false,
};

const ViewCartJsonSchema = {
  type: 'object' as const,
  properties: {},
  additionalProperties: false,
};

const PreviewOrderJsonSchema = {
  type: 'object' as const,
  properties: {
    budget: { type: 'integer' as const, minimum: 1, maximum: 100000 },
  },
  additionalProperties: false,
};

const PlaceOrderJsonSchema = {
  type: 'object' as const,
  properties: {
    confirmation_id: { type: 'string' as const, format: 'uuid' },
    reconfirmed: { type: 'boolean' as const },
  },
  required: ['confirmation_id'],
  additionalProperties: false,
};

const TrackOrderJsonSchema = {
  type: 'object' as const,
  properties: {
    order_id: { type: 'string' as const, format: 'uuid' },
  },
  required: ['order_id'],
  additionalProperties: false,
};

const CancelOrderJsonSchema = {
  type: 'object' as const,
  properties: {
    order_id: { type: 'string' as const, format: 'uuid' },
  },
  required: ['order_id'],
  additionalProperties: false,
};

// Tool definitions for MCP SDK
const TOOLS = [
  {
    name: 'search_restaurants' as const,
    description: 'Search restaurants with optional filters',
    inputSchema: SearchRestaurantsJsonSchema,
  },
  {
    name: 'get_menu' as const,
    description: 'Get menu for a restaurant',
    inputSchema: GetMenuJsonSchema,
  },
  {
    name: 'add_to_cart' as const,
    description: 'Add a dish to the cart',
    inputSchema: AddToCartJsonSchema,
  },
  {
    name: 'view_cart' as const,
    description: 'View current cart contents',
    inputSchema: ViewCartJsonSchema,
  },
  {
    name: 'preview_order' as const,
    description: 'Preview order and create confirmation',
    inputSchema: PreviewOrderJsonSchema,
  },
  {
    name: 'place_order' as const,
    description: 'Place order using confirmation',
    inputSchema: PlaceOrderJsonSchema,
  },
  {
    name: 'track_order' as const,
    description: 'Track order status',
    inputSchema: TrackOrderJsonSchema,
  },
  {
    name: 'cancel_order' as const,
    description: 'Cancel an order',
    inputSchema: CancelOrderJsonSchema,
  },
];

// ============================================
// MCP Error Handling
// ============================================

class McpError extends Error {
  public readonly code: string;
  public readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'McpError';
    this.code = code;
    this.details = details;
  }
}

function toMcpError(error: unknown): { code: string; message: string; details?: Record<string, unknown> } {
  if (isAppError(error)) {
    return {
      code: error.code,
      message: error.message,
      details: error.details,
    };
  }
  if (error instanceof z.ZodError) {
    return {
      code: 'VALIDATION_ERROR',
      message: 'Invalid input',
      details: { errors: error.errors.map(e => `${e.path.join('.')}: ${e.message}`) },
    };
  }
  if (error instanceof McpError) {
    return { code: error.code, message: error.message, details: error.details };
  }
  if (error instanceof Error) {
    return {
      code: 'INTERNAL_ERROR',
      message: error.message,
    };
  }
  return {
    code: 'INTERNAL_ERROR',
    message: 'Unknown error',
  };
}

// ============================================
// MCP Tool Handlers
// ============================================

interface ToolContext {
  userId: string;
}

async function handleSearchRestaurants(args: unknown, context: ToolContext): Promise<CallToolResult> {
  const input = SearchRestaurantsInputSchema.parse(args);
  const result = await searchRestaurants(input);
  return { content: [{ type: 'text', text: JSON.stringify(result) }] };
}

async function handleGetMenu(args: unknown, context: ToolContext): Promise<CallToolResult> {
  const input = GetMenuInputSchema.parse(args);
  const result = await getMenu(input.restaurant_id);
  return { content: [{ type: 'text', text: JSON.stringify(result) }] };
}

async function handleAddToCart(args: unknown, context: ToolContext): Promise<CallToolResult> {
  const input = AddToCartInputSchema.parse(args);
  const cart = await addToCart(context.userId, { dishId: input.dish_id, quantity: input.quantity });
  const result = {
    cart_id: cart.id,
    items: cart.items.map(item => ({
      dish_id: item.dishId,
      dish_name: item.dishName,
      quantity: item.quantity,
      price: item.price,
      line_total: item.lineTotal,
    })),
    total: cart.total,
    restaurant_id: cart.restaurantId,
  };
  return { content: [{ type: 'text', text: JSON.stringify(result) }] };
}

async function handleViewCart(args: unknown, context: ToolContext): Promise<CallToolResult> {
  const cart = await getOrCreateActiveCart(context.userId);
  const result = {
    cart_id: cart.id,
    items: cart.items.map(item => ({
      dish_id: item.dishId,
      dish_name: item.dishName,
      quantity: item.quantity,
      price: item.price,
      line_total: item.lineTotal,
    })),
    total: cart.total,
    restaurant_id: cart.restaurantId,
  };
  return { content: [{ type: 'text', text: JSON.stringify(result) }] };
}

async function handlePreviewOrder(args: unknown, context: ToolContext): Promise<CallToolResult> {
  const input = z.object({ budget: z.number().int().positive().max(100000).optional() }).parse(args);
  const result = await previewOrder(context.userId, { budget: input.budget });
  return { content: [{ type: 'text', text: JSON.stringify(result) }] };
}

async function handlePlaceOrder(args: unknown, context: ToolContext): Promise<CallToolResult> {
  const input = z.object({ confirmation_id: z.string().uuid(), reconfirmed: z.boolean().optional() }).parse(args);
  const result = await placeOrder(context.userId, { confirmationId: input.confirmation_id, reconfirmed: input.reconfirmed });
  return { content: [{ type: 'text', text: JSON.stringify(result) }] };
}

async function handleTrackOrder(args: unknown, context: ToolContext): Promise<CallToolResult> {
  const input = TrackOrderInputSchema.parse(args);
  const result = await trackOrder(context.userId, input.order_id);
  return { content: [{ type: 'text', text: JSON.stringify(result) }] };
}

async function handleCancelOrder(args: unknown, context: ToolContext): Promise<CallToolResult> {
  const input = CancelOrderInputSchema.parse(args);
  const result = await cancelOrder(context.userId, input.order_id);
  return { content: [{ type: 'text', text: JSON.stringify(result) }] };
}

const TOOL_HANDLERS: Record<string, (args: unknown, context: ToolContext) => Promise<CallToolResult>> = {
  search_restaurants: handleSearchRestaurants,
  get_menu: handleGetMenu,
  add_to_cart: handleAddToCart,
  view_cart: handleViewCart,
  preview_order: handlePreviewOrder,
  place_order: handlePlaceOrder,
  track_order: handleTrackOrder,
  cancel_order: handleCancelOrder,
};

// ============================================
// MCP Server Factory
// ============================================

export function createMcpServer(): Server {
  const server = new Server(
    {
      name: 'twiggy-genie',
      version: '1.0.0',
    },
    {
      capabilities: {
        tools: {},
      },
    }
  );

  // Register tools/list handler
  server.setRequestHandler(ListToolsRequestSchema, async (): Promise<ListToolsResult> => {
    // Define tools with explicit type assertion to satisfy MCP SDK types
    const tools: Array<{
      name: string;
      description: string;
      inputSchema: {
        type: 'object';
        properties: Record<string, object>;
        required?: string[];
        additionalProperties: boolean;
      };
    }> = [
      {
        name: 'search_restaurants',
        description: 'Search restaurants with optional filters',
        inputSchema: {
          type: 'object',
          properties: {
            city: { type: 'string' },
            cuisine: { type: 'string' },
            price_band: { type: 'integer', minimum: 1, maximum: 3 },
            is_open: { type: 'boolean' },
            limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
            offset: { type: 'integer', minimum: 0, default: 0 },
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
            quantity: { type: 'integer', minimum: 1, maximum: 100, default: 1 },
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
    return { tools };
  });

  // Register tools/call handler
  server.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> => {
    const { name } = request.params;
    const args = request.params.arguments ?? {};

    // Extract userId from request context (set by auth middleware)
    const userId = (request as any).userId;
    if (!userId) {
      throw new McpError('UNAUTHORIZED', 'Authentication required');
    }

    const handler = TOOL_HANDLERS[name];
    if (!handler) {
      throw new McpError('METHOD_NOT_FOUND', `Unknown tool: ${name}`);
    }

    try {
      return await handler(args, { userId });
    } catch (error) {
      const mcpError = toMcpError(error);
      // Return error as structured content
      return {
        content: [{ type: 'text', text: JSON.stringify(mcpError) }],
        isError: true,
      };
    }
  });

  return server;
}

// ============================================
// Fastify MCP Route Registration
// ============================================

let mcpServerInstance: ReturnType<typeof createMcpServer> | null = null;
let transportInstance: StreamableHTTPServerTransport | null = null;

export function getMcpServer(): ReturnType<typeof createMcpServer> {
  if (!mcpServerInstance) {
    mcpServerInstance = createMcpServer();
  }
  return mcpServerInstance;
}

export async function registerMcpRoutes(app: FastifyInstance): Promise<void> {
  const mcpServer = getMcpServer();

  // Create transport
  transportInstance = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => crypto.randomUUID(),
  });

  // Connect server to transport
  await mcpServer.connect(transportInstance);

  // Disable body parsing for MCP endpoint - transport needs raw request body
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (req, payload, done) => {
    done(null, payload);
  });

  // MCP endpoint with Bearer auth
  app.all('/mcp', {
    config: {
      body: { parse: false }, // Disable Fastify body parsing for MCP endpoint
    },
  }, async (request, reply) => {
    // Extract Bearer token
    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      return reply.code(401).send({
        code: 'UNAUTHORIZED',
        message: 'Authorization header required',
      });
    }

    const token = authHeader.slice(7);
    try {
      const payload = await verifyAccessToken(token);
      // Attach userId to request for tool handlers
      (request as any).userId = payload.userId;
    } catch (error) {
      return reply.code(401).send({
        code: 'UNAUTHORIZED',
        message: 'Invalid or expired token',
      });
    }

    // Handle the MCP request via transport
    await transportInstance!.handleRequest(request.raw, reply.raw);
  });

  // Cleanup on shutdown
  app.addHook('onClose', async () => {
    if (transportInstance) {
      await transportInstance.close();
      transportInstance = null;
    }
    if (mcpServerInstance) {
      await mcpServerInstance.close();
      mcpServerInstance = null;
    }
  });
}

export { toMcpError, McpError };
export type { ToolContext };