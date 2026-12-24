import React from 'react';
import { useApp } from './store';

interface ToolStatus {
  name: string;
  status: 'pending' | 'success' | 'error';
  input?: any;
  output?: any;
}

export function ToolStatusPanel() {
  const { conversation } = useApp();

  // Collect unique tool calls from conversation turns
  const toolCalls: Array<{
    name: string;
    status: 'success';
    input: any;
    output: any;
  }> = [];

  conversation.turns.forEach((turn) => {
    turn.tool_calls.forEach((tc: any) => {
      const existing = toolCalls.find((t) => t.name === tc.name);
      if (!existing) {
        toolCalls.push({
          name: tc.name,
          status: 'success',
          input: tc.input,
          output: tc.output,
        });
      }
    });
  });

  return (
    <div className="space-y-2">
      {toolCalls.length === 0 ? (
        <div className="text-xs text-gray-400 text-center py-4">No tool calls yet</div>
      ) : (
        toolCalls.map((tc) => (
          <div key={tc.name} className="p-3 bg-gray-50 rounded border border-gray-200">
            <div className="flex items-start gap-2 mb-1">
              <span className="w-2 h-2 rounded-full bg-green-500" />
              <span className="text-xs font-medium text-gray-900">{tc.name}</span>
            </div>
            <div className="text-xs text-gray-600">
              {JSON.stringify(tc.input || {}).slice(0, 80)}{tc.input &&
              JSON.stringify(tc.input).length > 80 ? '...' : ''}
            </div>
          </div>
        ))
      )}
    </div>
  );
}
