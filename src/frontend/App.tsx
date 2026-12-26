import React, { useEffect, useState } from 'react';
import { useApp } from './store';
import { getAuthState, subscribeToAuth, loginUser, registerUser, logout, refreshAccessToken, getCurrentCart } from './api';
import { Chat } from './Chat';
import { CartDrawer } from './CartDrawer';
import { ToolStatusPanel } from './ToolStatusPanel';
import { OrderPreview } from './OrderPreview';
import { ClarificationDialog } from './ClarificationDialog';

export function App() {
  const { cart, setCart, setIsAuthenticated, isAuthenticated } = useApp();
  const [isLoading, setIsLoading] = useState(true);
  const [showAuth, setShowAuth] = useState(false);
  const [showRegister, setShowRegister] = useState(false);
  const [showOrderPreview, setShowOrderPreview] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const restoreSession = async () => {
      if (!getAuthState().accessToken) {
        try {
          await refreshAccessToken();
        } catch {
          // A missing or expired refresh cookie means the user is signed out.
        }
      }
      if (active) {
        setIsAuthenticated(!!getAuthState().accessToken);
        setIsLoading(false);
      }
    };
    void restoreSession();
    return () => {
      active = false;
    };
  }, [setIsAuthenticated]);

  useEffect(() => {
    const unsub = subscribeToAuth((state) => {
      setIsAuthenticated(!!state.accessToken);
    });
    return unsub;
  }, []);

  useEffect(() => {
    let active = true;
    if (!isAuthenticated) {
      setCart({
        id: null,
        userId: null,
        restaurantId: null,
        restaurantName: null,
        status: null,
        items: [],
        total: 0,
        itemCount: 0,
      });
      return () => { active = false; };
    }

    void getCurrentCart()
      .then((currentCart) => { if (active) setCart(currentCart); })
      .catch(() => {
        if (active) setCart({ id: null, userId: null, restaurantId: null, restaurantName: null, status: null, items: [], total: 0, itemCount: 0 });
      });
    return () => { active = false; };
  }, [isAuthenticated, setCart]);

  const handleLogin = async (data: { email: string; password: string }) => {
    await loginUser(data);
    setShowAuth(false);
    setAuthError(null);
  };

  const handleRegister = async (data: {
    email: string;
    password: string;
    address?: string;
    city?: string;
    lat?: number;
    lng?: number;
    diet?: string;
    allergens?: string[];
    defaultBudget?: number | null;
  }) => {
    await registerUser(data);
    setShowAuth(false);
    setAuthError(null);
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
            {!showAuth && !showRegister && (
              <>
                <button
                  onClick={() => {
                    setAuthError(null);
                    setShowAuth(true);
                  }}
                  className="w-full py-3 px-4 bg-blue-600 text-white rounded-lg font-medium hover:bg-blue-700 transition-colors"
                >
                  Login
                </button>
                <button
                  onClick={() => {
                    setAuthError(null);
                    setShowAuth(true);
                    setShowRegister(true);
                  }}
                  className="w-full py-3 px-4 bg-white border border-gray-300 text-gray-700 rounded-lg font-medium hover:bg-gray-50 transition-colors"
                >
                  Register
                </button>
              </>
            )}
            {showAuth && !showRegister && (
              <form
                className="space-y-3"
                onSubmit={async (event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  try {
                    await handleLogin({ email: String(form.get('email')), password: String(form.get('password')) });
                  } catch (error) {
                    setAuthError(error instanceof Error ? error.message : 'Login failed. Please try again.');
                  }
                }}
              >
                <div>
                  <label htmlFor="login-email" className="block text-sm font-medium text-gray-700">Email</label>
                  <input id="login-email" name="email" type="email" required autoComplete="email" className="w-full py-3 px-4 border border-gray-300 rounded-lg text-gray-900" />
                </div>
                <div>
                  <label htmlFor="login-password" className="block text-sm font-medium text-gray-700">Password</label>
                  <input id="login-password" name="password" type="password" required autoComplete="current-password" className="w-full py-3 px-4 border border-gray-300 rounded-lg text-gray-900" />
                </div>
                {authError && <p role="alert" className="text-sm text-red-700">{authError}</p>}
                <button type="submit" className="w-full py-3 px-4 bg-blue-600 text-white rounded-lg font-medium hover:bg-blue-700">Login</button>
                <button type="button" onClick={() => { setShowAuth(false); setAuthError(null); }} className="w-full py-3 px-4 text-gray-600 font-medium hover:text-gray-900">Back</button>
              </form>
            )}
            {showRegister && (
              <form
                className="space-y-3"
                onSubmit={async (event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  try {
                    await handleRegister({
                      email: String(form.get('email')),
                      password: String(form.get('password')),
                      address: String(form.get('address') ?? '').trim() || undefined,
                      city: String(form.get('city') ?? '').trim() || undefined,
                      lat: 12.9716,
                      lng: 77.5946,
                      diet: 'VEG',
                      allergens: [],
                      defaultBudget: 10000,
                    });
                    setShowRegister(false);
                  } catch (error) {
                    setAuthError(error instanceof Error ? error.message : 'Registration failed. Please try again.');
                  }
                }}
              >
                <div>
                  <label htmlFor="register-email" className="block text-sm font-medium text-gray-700">
                    Email
                  </label>
                  <input
                    id="register-email"
                    name="email"
                    type="email"
                    required
                    autoComplete="email"
                    placeholder="Email"
                    className="w-full py-3 px-4 border border-gray-300 rounded-lg text-gray-900 placeholder-gray-500 focus:ring-2 focus:ring-blue-600 focus:border-blue-600 outline-none transition-all"
                  />
                </div>
                <div>
                  <label htmlFor="register-password" className="block text-sm font-medium text-gray-700">
                    Password
                  </label>
                  <input
                    id="register-password"
                    name="password"
                    type="password"
                    minLength={8}
                    required
                    autoComplete="new-password"
                    placeholder="Password (min 8 chars)"
                    className="w-full py-3 px-4 border border-gray-300 rounded-lg text-gray-900 placeholder-gray-500 focus:ring-2 focus:ring-blue-600 focus:border-blue-600 outline-none transition-all"
                  />
                </div>
                <div>
                  <label htmlFor="register-address" className="block text-sm font-medium text-gray-700">
                    Delivery Address
                  </label>
                  <input
                    id="register-address"
                    name="address"
                    type="text"
                    autoComplete="street-address"
                    placeholder="Delivery Address"
                    className="w-full py-3 px-4 border border-gray-300 rounded-lg text-gray-900 placeholder-gray-500 focus:ring-2 focus:ring-blue-600 focus:border-blue-600 outline-none transition-all"
                  />
                </div>
                <div>
                  <label htmlFor="register-city" className="block text-sm font-medium text-gray-700">
                    City
                  </label>
                  <input
                    id="register-city"
                    name="city"
                    type="text"
                    autoComplete="address-level2"
                    placeholder="City"
                    className="w-full py-3 px-4 border border-gray-300 rounded-lg text-gray-900 placeholder-gray-500 focus:ring-2 focus:ring-blue-600 focus:border-blue-600 outline-none transition-all"
                  />
                </div>
                {authError && <p role="alert" className="text-sm text-red-700">{authError}</p>}
                <button type="submit" className="w-full py-3 px-4 bg-blue-600 text-white rounded-lg font-medium hover:bg-blue-700 transition-colors">
                  Register
                </button>
                <button
                  type="button"
                  onClick={() => setShowRegister(false)}
                  className="w-full py-3 px-4 text-gray-600 font-medium hover:text-gray-900"
                >
                  Back to login
                </button>
              </form>
            )}
          </div>
          <p className="mt-6 text-sm text-gray-500 text-center">
            Already have an account?{' '}
            <button
              onClick={() => {
                setAuthError(null);
                setShowRegister(false);
                setShowAuth(true);
              }}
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
