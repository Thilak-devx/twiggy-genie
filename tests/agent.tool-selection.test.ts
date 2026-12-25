import { AgentEvent, processAgentMessage } from '../src/agent/service';

type Completion = {
  choices: Array<{ message: { content: string | null; tool_calls?: any[] | null } }>;
};

function mockGroq(completions: Completion[]) {
  const requests: any[] = [];
  const create = vi.fn(async (request: any) => {
    requests.push(request);
    const completion = completions.shift();
    if (!completion) throw new Error('Unexpected model request');
    return completion;
  });
  return { groq: { chat: { completions: { create } } } as any, requests, create };
}

async function collectEvents(generator: AsyncGenerator<AgentEvent, void, unknown>): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  for await (const event of generator) events.push(event);
  return events;
}

describe('agent tool selection allows clarification without weakening backend action paths', () => {
  it('asks for clarification with no MCP call when essential request details are missing', async () => {
    const { groq, requests } = mockGroq([{
      choices: [{ message: { content: 'Which city or cuisine should I search for?', tool_calls: null } }],
    }]);
    const client = { callTool: vi.fn() } as any;
    const events = await collectEvents(await processAgentMessage('user-ref', 'test-token', 'Find a restaurant for me.', undefined, [], { client, groq }));

    expect(requests[0].tool_choice).toBe('auto');
    expect(requests[0].messages[0].content).toContain('ask the user a clarifying question without calling a tool');
    expect(events).toContainEqual({ type: 'response', content: 'Which city or cuisine should I search for?' });
    expect(client.callTool).not.toHaveBeenCalled();
  });

  it('calls the MCP tool for current platform data and uses the result to respond', async () => {
    const { groq, requests, create } = mockGroq([
      { choices: [{ message: { content: null, tool_calls: [{
        id: 'call-search-1', type: 'function', function: { name: 'search_restaurants', arguments: '{"city":"Pune"}' },
      }] } }] },
      { choices: [{ message: { content: 'I found restaurants in Pune.' } }] },
    ]);
    const client = { callTool: vi.fn(async () => ({ content: [{ type: 'text', text: '{"restaurants":[{"id":"R001"}]}' }] })) } as any;
    const events = await collectEvents(await processAgentMessage('user-ref', 'test-token', 'Find restaurants in Pune.', undefined, [], { client, groq }));

    expect(requests[0].tool_choice).toBe('auto');
    expect(client.callTool).toHaveBeenCalledWith({ name: 'search_restaurants', arguments: { city: 'Pune' } }, undefined, { signal: undefined });
    expect(events.map((event) => event.type)).toEqual(['thinking', 'tool_call', 'tool_result', 'response']);
    expect(events.at(-1)).toMatchObject({ type: 'response', content: 'I found restaurants in Pune.' });
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('answers general questions without making an MCP call', async () => {
    const { groq } = mockGroq([{
      choices: [{ message: { content: 'I can help you browse food options.', tool_calls: null } }],
    }]);
    const client = { callTool: vi.fn() } as any;
    const events = await collectEvents(await processAgentMessage('user-ref', 'test-token', 'What can you help me with?', undefined, [], { client, groq }));

    expect(events.at(-1)).toMatchObject({ type: 'response', content: 'I can help you browse food options.' });
    expect(client.callTool).not.toHaveBeenCalled();
  });
});
