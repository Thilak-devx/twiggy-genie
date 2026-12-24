import React, { useEffect, useState } from 'react';
import { useApp } from './store';
import { getAuthState, subscribeToAuth, loginUser, registerUser, logout } from './api';
import { Chat } from './Chat';
import { CartDrawer } from './CartDrawer';
import { ToolStatusPanel } from './ToolStatusPanel';
import { OrderPreview } from './OrderPreview';
import { ClarificationDialog } from './ClarificationDialog';

export function App() {
  const { cart, setIsAuthenticated } = useApp();
  const [isLoading, setIsLoading] = useState(true);
  const [showAuth, setShowAuth] = useState(false);
  const [showOrderPreview, setShowOrderPreview] = useState(false);

  useEffect(() => {
    const auth = getAuthState();
    setIsAuthenticated(!!auth.accessToken);
    setIsLoading(false);
  }, [setIsAuthenticated]);

  useEffect(() => {
    const unsub = subscribeToAuth((state) => {
      setIsAuthenticated(!!state.accessToken);
    });
    return unsub;
  }, []);

  const handleLogin = async (data: { email: string; password: string }) => {
    await loginUser(data);
    setShowAuth(false);
  };

  const handleRegister = async (data: {
    email: string;
    password: string;
    address?: string;
    lat?: number;
    lng?: number;
    diet?: string;
    allergens?: string[];
    defaultBudget?: number | null;
  }) => {
    await registerUser(data);
    setShowAuth(false);
  };

  const handleLogout = async () => {
    await logout();
  };

  if (isLoading) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-gray-50">
        <div className="flex flex-col items-center gap-2">
          <div className="w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin" />
          <p className="text-gray-600">Loading...</p>
        </div>
      </div>
    );
  }

  if (!getAuthState().accessToken) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-gray-50">
        <div className="w-full max-w-md p-8 bg-white rounded-xl shadow-lg">
          <div className="text-center mb-8">
            <h1 className="text-2xl font-bold text-gray-900">Twiggy Genie</h1>
            <p className="text-gray-600">AI-powered food ordering agent</p>
          </div>
          <div className="space-y-4">
            <button
              onClick={() => setShowAuth(true)}
              className="w-full py-3 px-4 bg-blue-600 text-white rounded-lg font-medium hover:bg-blue-700 transition-colors"
            >
              Login
            </button>
            <button
              onClick={() => setShowAuth(true)}
              className="w-full py-3 px-4 bg-white border border-gray-300 text-gray-700 rounded-lg font-medium hover:bg-gray-50 transition-colors"
            >
              Register
            </button>
          </div>
          <p className="mt-6 text-sm text-gray-500 text-center">
            Already have an account?{' '}
            <button
              onClick={() => setShowAuth(true)}
              className="text-blue-600 font-medium hover:underline"
            >
              Sign in
            </button>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen w-screen bg-gray-50">
      {/* Sidebar */}
      <div className="hidden lg:flex flex-col w-64 bg-white border-r border-gray-200">
        <div className="p-6">
          <h1 className="text-xl font-bold text-gray-900">Twiggy Genie</h1>
          <p className="text-sm text-gray-500 mt-2">AI food ordering agent</p>
        </div>
        <CartDrawer onCheckout={() => setShowOrderPreview(true)} />
        <div className="mt-4 p-6 border-t border-gray-200">
          <button
            onClick={handleLogout}
            className="w-full py-2 px-4 text-gray-600 rounded-lg hover:bg-gray-100 transition-colors"
          >
            Logout
          </button>
        </div>
      </div>

      {/* Main content */}
      <div className="flex-1 flex flex-col overflow-hidden bg-gray-50">
        <header className="h-16 border-b border-gray-200 bg-white px-6 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 bg-blue-600 rounded-lg flex items-center justify-center">
              <span className="text-white text-sm font-bold">TG</span>
            </div>
            <h1 className="text-lg font-semibold text-gray-900">Genie Chat</h1>
          </div>
          <div className="flex items-center gap-4">
            {cart.items.length > 0 && (
              <button
                type="button"
                onClick={() => setShowOrderPreview(true)}
                className="rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-700 lg:hidden"
              >
                Checkout · {cart.itemCount}
              </button>
            )}
            <div className="flex items-center gap-2 px-3 py-1 bg-white border border-gray-200 rounded-full">
              <span className="w-2 h-2 rounded-full bg-green-500" />
              <span className="text-sm text-gray-600">Online</span>
            </div>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto p-6">
          <Chat />
        </div>

        {/* Tool Status Panel - fixed on right */}
        <div className="w-80 border-l border-gray-200 bg-white p-4 flex flex-col gap-4">
          <h2 className="text-sm font-semibold text-gray-900 mb-2">Tool Status</h2>
          <ToolStatusPanel />
        </div>
      </div>

      {/* Order Preview Modal */}
      <OrderPreview isOpen={showOrderPreview} onClose={() => setShowOrderPreview(false)} />

      {/* Clarification Dialog */}
      <ClarificationDialog />
    </div>
  );
}
