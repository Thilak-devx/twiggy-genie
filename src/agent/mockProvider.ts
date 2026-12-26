/**
 * Mock AI Provider for E2E Testing
 *
 * Provides deterministic, rule-based responses instead of calling the real Groq API.
 * Only active when AI_PROVIDER=mock environment variable is set.
 * Never makes live API calls - all responses are generated locally.
 */

export interface MockAgentEvent {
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

/**
 * Mock provider that implements the same chat.completions.create surface used
 * by the agent service. It selects tools deterministically from the latest
 * user message and never connects to a provider.
 */
export class MockGroqProvider {
  readonly chat = {
    completions: {
      create: async (params: any) => this.createCompletion(params),
    },
  };

  private async createCompletion(params: any): Promise<any> {
    const messages = Array.isArray(params.messages) ? params.messages : [];
    const lastUserMessage = [...messages].reverse().find((entry: any) => entry.role === 'user')?.content ?? '';
    const tools = Array.isArray(params.tools) ? params.tools : [];
    const toolNames = tools.map((tool: any) => tool.function?.name).filter((name: unknown) => typeof name === 'string');
    const normalizedMessage = String(lastUserMessage).toLowerCase();
    const toolCall = this.selectTool(normalizedMessage, toolNames);

    if (toolCall) {
      return {
        choices: [{
          finish_reason: 'tool_calls',
          message: {
            content: null,
            tool_calls: [{
              id: `mock-call-${Date.now()}`,
              type: 'function',
              function: { name: toolCall.name, arguments: JSON.stringify(toolCall.args) },
            }],
          },
        }],
      };
    }

    return {
      choices: [{
        finish_reason: 'stop',
        message: { content: this.generateTextResponse(normalizedMessage), tool_calls: null },
      }],
    };
  }

  private selectTool(message: string, availableTools: string[]): { name: string; args: any } | null {
    if (availableTools.includes('add_to_cart') && message.includes('add')) {
      const dishId = message.match(/\bD\d{4}\b/i)?.[0]?.toUpperCase() ?? 'D0001';
      const quantity = message.match(/\b(?:quantity|qty)\s*(?:of\s*)?(\d+)\b/i)?.[1];
      return { name: 'add_to_cart', args: { dish_id: dishId, quantity: quantity ? Number(quantity) : 1 } };
    }

    if (availableTools.includes('get_menu') && message.includes('menu')) {
      const restaurantMatch = message.match(/restaurant\s+(R\d{3})/i);
      return { name: 'get_menu', args: { restaurant_id: restaurantMatch?.[1]?.toUpperCase() ?? 'R001' } };
    }

    if (
      availableTools.includes('search_restaurants') &&
      (message.includes('search') || message.includes('find') || message.includes('restaurant'))
    ) {
      const cityMatch = message.match(/\bin\s+([\p{L}-]+)/iu);
      return {
        name: 'search_restaurants',
        args: { city: cityMatch?.[1] ?? 'Bengaluru', is_open: true, limit: 20 },
      };
    }

    if (availableTools.includes('preview_order') && message.includes('preview')) {
      return { name: 'preview_order', args: {} };
    }

    return null;
  }

  private generateTextResponse(message: string): string {
    if (message.includes('hello') || message.includes('hi')) {
      return "Hello! I'm Twiggy Genie, your AI food ordering assistant. How can I help you today?";
    }
    if (message.includes('help')) {
      return 'I can help you search for restaurants, browse menus, add items to your cart, preview orders, and more! What would you like to do?';
    }
    if (message.includes('thank')) return "You're welcome! Is there anything else I can help you with?";
    return "I'm here to help with your food ordering needs. You can ask me to search for restaurants, view menus, add items to your cart, or preview orders.";
  }
}

export const mockGroqProvider = new MockGroqProvider();
