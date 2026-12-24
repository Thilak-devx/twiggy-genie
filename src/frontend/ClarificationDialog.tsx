import React, { useState } from 'react';

interface ClarificationDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: (response: string) => void;
  message: string;
}

export function ClarificationDialog({
  open,
  onClose,
  onConfirm,
  message,
}: ClarificationDialogProps) {
  const [response, setResponse] = useState('');

  return (
    <div
      className={`fixed inset-0 z-50 ${open ? 'flex' : 'hidden'}`}
    >
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div className="absolute inset-y-0 right-0 w-full max-w-md p-4 bg-white shadow-2xl">
        <div className="flex justify-between items-center mb-4">
          <h2 className="text-lg font-bold text-gray-900">Clarification Needed</h2>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-gray-600"
          >
            ✕
          </button>
        </div>

        <div className="space-y-4">
          <p className="text-sm text-gray-900">{message}</p>
          <textarea
            className="w-full h-24 px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none"
            placeholder="Your response..."
            value={response}
            onChange={(e) => setResponse(e.target.value)}
          />
        </div>

        <div className="flex gap-3 mt-6">
          <button
            onClick={() => {
              onConfirm(response);
              setResponse('');
            }}
            disabled={!response.trim()}
            className="flex-1 py-3 bg-blue-600 text-white rounded-lg font-semibold hover:bg-blue-700 disabled:bg-gray-300"
          >
            Confirm
          </button>
          <button
            onClick={onClose}
            className="flex-1 py-3 bg-gray-200 text-gray-700 rounded-lg font-semibold hover:bg-gray-300"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
