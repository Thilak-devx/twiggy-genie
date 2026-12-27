import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useApp } from './store';
import { createConversation, getCurrentCart, streamAgent } from './api';
import { getOrCreateConversationId } from './conversationSession';
import { ChatMessage } from './ChatMessage';

export function Chat() {
  const { conversation, addTurn, setTurns, setCurrentConversation, cart, setCart } = useApp();
  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [conversation.turns, isStreaming]);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || isStreaming) return;

    const userMessage = input;
    setInput('');

    // Add user turn
    const userTurn = {
      turn_id: `turn-${Date.now()}`,
      role: 'user' as const,
      content: userMessage,
      tool_calls: [],
      created_at: new Date().toISOString(),
    };
    addTurn(userTurn);

    setIsStreaming(true);
    abortControllerRef.current = new AbortController();

    try {
      const conversationId = await getOrCreateConversationId(
        conversation.currentConversationId,
        userMessage,
        createConversation,
      );
      setCurrentConversation(conversationId);
      for await (const event of streamAgent(userMessage, conversationId, abortControllerRef.current.signal)) {
        switch (event.type) {
          case 'tool_call': {
            addTurn({
              turn_id: `turn-${Date.now()}-${event.toolName}`,
              role: 'assistant',
              content: `Calling ${event.toolName}...`,
              tool_calls: [{ name: event.toolName, input: event.toolInput }],
              created_at: new Date().toISOString(),
            });
            break;
          }
          case 'tool_result': {
            // Update the last tool turn with result
            break;
          }
          case 'response': {
            addTurn({
              turn_id: `turn-${Date.now()}`,
              role: 'assistant',
              content: event.content || '',
              tool_calls: [],
              created_at: new Date().toISOString(),
            });
            break;
          }
          case 'confirmation': {
            // Handle order confirmation
            break;
          }
          case 'clarification': {
            // Handle clarification request
            break;
          }
          case 'error': {
            addTurn({
              turn_id: `turn-${Date.now()}-error`,
              role: 'assistant',
              content: `Error: ${event.content}`,
              tool_calls: [],
              created_at: new Date().toISOString(),
            });
            break;
          }
        }
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        addTurn({
          turn_id: `turn-${Date.now()}-error`,
          role: 'assistant',
          content: `Error: ${err.message}`,
          tool_calls: [],
          created_at: new Date().toISOString(),
        });
      }
    } finally {
      try {
        setCart(await getCurrentCart());
      } catch {
        // Preserve the current view if a follow-up cart refresh is unavailable.
      }
      setIsStreaming(false);
      abortControllerRef.current = null;
    }
  };

  const handleCancel = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    setIsStreaming(false);
  };

  return (
    <div className="flex-1 flex flex-col min-w-0">
      <div className="flex-1 overflow-y-auto p-6 space-y-4">
        {conversation.turns.map((turn) => (
          <ChatMessage key={turn.turn_id} turn={turn} />
        ))}
        {isStreaming && (
          <div className="flex items-start gap-3 animate-pulse">
            <div className="w-8 h-8 rounded-full bg-blue-100 flex items-center justify-center text-blue-600">
              <span className="text-xs">G</span>
            </div>
            <div className="flex-1">
              <div className="h-3 bg-gray-200 rounded w-3/4 mb-2" />
              <div className="h-3 bg-gray-200 rounded w-1/2" />
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      <div className="border-t border-gray-200 bg-white p-4">
        <form onSubmit={handleSubmit} className="flex gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask me to search restaurants, add to cart, preview order..."
            className="flex-1 px-4 py-2 bg-white border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none"
            disabled={isStreaming}
          />
          <button
            type="submit"
            disabled={isStreaming || !input.trim()}
            className="px-6 py-2 bg-blue-600 text-white rounded-lg font-medium hover:bg-blue-700 disabled:bg-gray-300 transition-colors"
          >
            {isStreaming ? 'Stop' : 'Send'}
          </button>
          {isStreaming && (
            <button
              type="button"
              onClick={handleCancel}
              className="px-6 py-2 bg-gray-200 text-gray-700 rounded-lg font-medium hover:bg-gray-300 transition-colors"
            >
              Cancel
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
