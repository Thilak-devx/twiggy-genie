import { describe, expect, it, vi } from 'vitest';
import { getOrCreateConversationId } from '../src/frontend/conversationSession';

describe('frontend conversation session', () => {
  it('creates a conversation for the first message and reuses its ID on later turns', async () => {
    const create = vi.fn(async () => ({ id: 'conversation-123' }));

    const firstId = await getOrCreateConversationId(null, 'Find open restaurants in Bangalore', create);
    const secondId = await getOrCreateConversationId(firstId, 'Show me the menu of Chaat Hub 1', create);
    const thirdId = await getOrCreateConversationId(secondId, 'In Bangalore', create);

    expect(firstId).toBe('conversation-123');
    expect(secondId).toBe(firstId);
    expect(thirdId).toBe(firstId);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith('Find open restaurants in Bangalore');
  });

  it('fails clearly when conversation creation does not return an ID', async () => {
    await expect(getOrCreateConversationId(null, 'Find restaurants', async () => ({ id: '' })))
      .rejects.toThrow('The conversation could not be started. Please try again.');
  });
});
