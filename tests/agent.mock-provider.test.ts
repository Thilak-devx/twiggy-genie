import { describe, expect, it } from 'vitest';
import { MockGroqProvider } from '../src/agent/mockProvider';

describe('deterministic mock provider cart arguments', () => {
  const provider = new MockGroqProvider();
  const tools = [{ type: 'function', function: { name: 'add_to_cart' } }];

  it('uses the explicitly requested dish identifier and quantity', async () => {
    const response = await provider.chat.completions.create({
      messages: [{ role: 'user', content: 'Add dish D0003 with quantity 2 to my cart' }],
      tools,
    });
    expect(response.choices[0].message.tool_calls[0].function).toMatchObject({
      name: 'add_to_cart',
      arguments: JSON.stringify({ dish_id: 'D0003', quantity: 2 }),
    });
  });

  it('keeps the safe default dish and quantity when the user does not specify them', async () => {
    const response = await provider.chat.completions.create({
      messages: [{ role: 'user', content: 'Add a veg dish to my cart' }],
      tools,
    });
    expect(JSON.parse(response.choices[0].message.tool_calls[0].function.arguments)).toEqual({
      dish_id: 'D0001',
      quantity: 1,
    });
  });
});
