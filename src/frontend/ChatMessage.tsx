import React from 'react';

interface ChatMessageProps {
  turn: {
    turn_id: string;
    role: 'user' | 'assistant';
    content: string;
    tool_calls: any[];
    created_at: string;
  };
}

export function ChatMessage({ turn }: ChatMessageProps) {
  const isUser = turn.role === 'user';
  const time = new Date(turn.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  return (
    <div className={`flex ${isUser ? 'flex-row-reverse' : 'flex-row'} mb-4`}>
      <div
        className={`max-w-[80%] px-4 py-2 rounded-2xl ${
          isUser
            ? 'bg-blue-600 text-white ml-auto'
            : 'bg-white border border-gray-200 text-gray-900'
        }`}
      >
        <p className="whitespace-pre-wrap">{turn.content}</p>
        {turn.tool_calls?.length > 0 && (
          <div className="mt-3">
            <h4 className="text-xs font-semibold text-gray-600 mb-1 uppercase tracking-tighter">
              Tool Calls
            </h4>
            <div className="space-y-1">
              {turn.tool_calls.map((tc: any) => (
                <div key={tc.name} className="bg-blue-50 p-2 rounded text-xs">
                  <div className="font-mono text-blue-800 text-xs">{tc.name}</div>
                  <div className="text-gray-600 text-xs mt-1">
                    {JSON.stringify(tc.input || {}).slice(0, 100)}{tc.input &&
                    JSON.stringify(tc.input).length > 100 ? '...' : ''}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        <span className={`text-xs mt-1 block ${
          isUser ? 'text-blue-400' : 'text-gray-400'
        }`}>{time}</span>
      </div>
    </div>
  );
}
