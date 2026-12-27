export interface CreatedConversation {
  id: string;
}

export async function getOrCreateConversationId(
  currentConversationId: string | null,
  title: string,
  create: (title: string) => Promise<CreatedConversation>,
): Promise<string> {
  if (currentConversationId) return currentConversationId;

  const conversation = await create(title);
  if (typeof conversation?.id !== 'string' || !conversation.id) {
    throw new Error('The conversation could not be started. Please try again.');
  }
  return conversation.id;
}
