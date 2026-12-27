/**
 * API client for Twiggy Genie frontend
 * Handles MCP Streamable HTTP calls and auth
 */

import { resolveBackendUrls } from './backendUrls';

const { apiBase: API_BASE, mcpBase: MCP_BASE } = resolveBackendUrls({
  VITE_API_BASE_URL: import.meta.env.VITE_API_BASE_URL,
  VITE_MCP_URL: import.meta.env.VITE_MCP_URL,
});

interface AuthState {
  accessToken: string | null;
  userId: string | null;
  email: string | null;
}

let authState: AuthState = {
  accessToken: null,
  userId: null,
  email: null,
};

let authListeners: Array<(state: AuthState) => void> = [];

export function setAuthState(state: Partial<AuthState>) {
  authState = { ...authState, ...state };
  authListeners.forEach((listener) => listener(authState));
}

export function subscribeToAuth(listener: (state: AuthState) => void) {
  authListeners.push(listener);
  listener(authState);
  return () => {
    authListeners = authListeners.filter((l) => l !== listener);
  };
}

export function getAuthState(): AuthState {
  return { ...authState };
}

export function setAccessToken(token: string, userId: string, email: string) {
  authState = { accessToken: token, userId, email };
  authListeners.forEach((listener) => listener(authState));
}

export function clearAuth() {
  authState = { accessToken: null, userId: null, email: null };
  authListeners.forEach((listener) => listener(authState));
}

async function handleResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const errorBody = await response.text();
    let message = `Request failed with status ${response.status}`;
    try {
      const parsed = JSON.parse(errorBody);
      message = parsed.message || message;
    } catch {
      // ignore parse error
    }
    throw new Error(message);
  }
  return (await response.json()) as T;
}

export async function registerUser(data: {
  email: string;
  password: string;
  address?: string;
  city?: string;
  lat?: number;
  lng?: number;
  diet?: string;
  allergens?: string[];
  defaultBudget?: number | null;
}) {
  const response = await fetch(`${API_BASE}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(data),
  });
  const result = await handleResponse<{
    user: { id: string; email: string };
    accessToken: string;
  }>(response);
  setAccessToken(result.accessToken, result.user.id, result.user.email);
  return result;
}

export async function loginUser(data: { email: string; password: string }) {
  const response = await fetch(`${API_BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(data),
  });
  const result = await handleResponse<{
    user: { id: string; email: string };
    accessToken: string;
  }>(response);
  setAccessToken(result.accessToken, result.user.id, result.user.email);
  return result;
}

export async function refreshAccessToken(): Promise<string> {
  const response = await fetch(`${API_BASE}/auth/refresh`, {
    method: 'POST',
    credentials: 'include', // sends httpOnly cookie
  });
  if (!response.ok) {
    throw new Error('Token refresh failed');
  }
  const result = await response.json<{ accessToken: string }>();
  setAccessToken(result.accessToken, authState.userId ?? '', authState.email ?? '');
  return result.accessToken;
}

export async function logout() {
  await fetch(`${API_BASE}/auth/logout`, {
    method: 'POST',
    credentials: 'include',
  });
  clearAuth();
}

async function authenticatedFetch(
  url: string,
  options: RequestInit = {},
): Promise<Response> {
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string>),
  };
  if (authState.accessToken) {
    headers['Authorization'] = `Bearer ${authState.accessToken}`;
  }

  const response = await fetch(url, {
    ...options,
    headers,
    credentials: 'include', // sends httpOnly refresh cookie
  });

  if (response.status === 401) {
    // Try to refresh the token
    try {
      await refreshAccessToken();
      // Retry with new token
      const newHeaders: Record<string, string> = {
        ...(options.headers as Record<string, string>),
      };
      if (authState.accessToken) {
        newHeaders['Authorization'] = `Bearer ${authState.accessToken}`;
      }
      return fetch(url, { ...options, headers: newHeaders, credentials: 'include' });
    } catch {
      clearAuth();
      throw new Error('Authentication failed. Please log in again.');
    }
  }

  return response;
}

async function callMcpTool<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const response = await authenticatedFetch(`${MCP_BASE}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { name, arguments: args },
      id: crypto.randomUUID(),
    }),
  });
  if (!response.ok) return handleResponse<T>(response);

  const rpc = await response.json();
  if (rpc.error) throw new Error(rpc.error.message || `MCP ${name} failed`);
  const result = rpc.result;
  const text = result?.content?.find((block: { type?: string }) => block.type === 'text')?.text;
  if (result?.isError) {
    let message = text || `MCP ${name} failed`;
    try {
      const structured = JSON.parse(message);
      message = structured.message || message;
    } catch {
      // Keep the server-provided text.
    }
    throw new Error(message);
  }
  if (typeof text !== 'string') throw new Error(`MCP ${name} returned no result`);
  return JSON.parse(text) as T;
}

export async function searchRestaurants(args: {
  city?: string;
  cuisine?: string;
  price_band?: number;
  is_open?: boolean;
  limit?: number;
  offset?: number;
}) {
  const response = await authenticatedFetch(`${MCP_BASE}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { name: 'search_restaurants', arguments: args },
      id: Date.now(),
    }),
  });
  return response.json();
}

export async function getMenu(args: { restaurant_id: string }) {
  const response = await authenticatedFetch(`${MCP_BASE}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { name: 'get_menu', arguments: args },
      id: Date.now(),
    }),
  });
  return response.json();
}

export async function addToCart(args: { dish_id: string; quantity?: number }) {
  const response = await authenticatedFetch(`${MCP_BASE}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { name: 'add_to_cart', arguments: args },
      id: Date.now(),
    }),
  });
  return response.json();
}

export async function viewCart() {
  const response = await authenticatedFetch(`${MCP_BASE}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { name: 'view_cart', arguments: {} },
      id: Date.now(),
    }),
  });
  return response.json();
}

export interface CurrentCart {
  id: string;
  userId: string;
  restaurantId: string | null;
  restaurantName: string | null;
  status: string;
  items: Array<{
    id: string;
    dishId: string;
    dishName: string;
    quantity: number;
    price: number;
    lineTotal: number;
    allergens: string[];
    prepMinutes: number;
  }>;
  total: number;
  itemCount: number;
};

async function cartRequest(url: string, method: string, body?: unknown): Promise<CurrentCart> {
  const response = await authenticatedFetch(`${API_BASE}${url}`, {
    method,
    ...(body === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  });
  const result = await handleResponse<{ cart: CurrentCart }>(response);
  return result.cart;
}

export function getCurrentCart(): Promise<CurrentCart> {
  return cartRequest('/cart', 'GET');
}

export function updateCurrentCartItem(dishId: string, quantity: number): Promise<CurrentCart> {
  return cartRequest(`/cart/items/${encodeURIComponent(dishId)}`, 'PATCH', { quantity });
}

export function removeCurrentCartItem(dishId: string): Promise<CurrentCart> {
  return cartRequest(`/cart/items/${encodeURIComponent(dishId)}`, 'DELETE');
}

export interface ServerOrderPreview {
  confirmation_id: string;
  total: number;
  eta_minutes: number;
  requires_reconfirmation: boolean;
  expires_at: string;
  items: Array<{ dishId: string; dishName: string; quantity: number; unitPrice: number; lineTotal: number }>;
  restaurant: { id: string; name: string };
  delivery_address: string;
}

export async function previewOrder(args: { budget?: number }): Promise<ServerOrderPreview> {
  return callMcpTool<ServerOrderPreview>('preview_order', args);
}

export async function placeOrder(args: { confirmation_id: string }) {
  return callMcpTool<{ order_id: string; status: string; total: number; eta_minutes: number }>('place_order', args);
}

export async function approveOrderConfirmation(
  confirmationId: string,
  stage: 'INITIAL' | 'HIGH_VALUE',
) {
  const response = await authenticatedFetch(`${API_BASE}/orders/${confirmationId}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stage }),
  });
  return handleResponse<{
    confirmationId: string;
    status: 'PENDING' | 'APPROVED';
    requiresSecondApproval: boolean;
    total: number;
  }>(response);
}

export interface TrackedOrder {
  order_id: string;
  status: string;
  eta_minutes: number;
  total: number;
  items: Array<{ dishId: string; dishName: string; quantity: number; price: number; lineTotal: number }>;
  restaurant: { id: string; name: string } | null;
  created_at: string;
}

export function trackOrder(args: { order_id: string }): Promise<TrackedOrder> {
  return callMcpTool<TrackedOrder>('track_order', args);
}

export function cancelOrder(args: { order_id: string }): Promise<{ order_id: string; status: string }> {
  return callMcpTool<{ order_id: string; status: string }>('cancel_order', args);
}

/**
 * Stream agent responses via authenticated POST with ReadableStream
 */
export async function* streamAgent(
  message: string,
  conversationId?: string | null,
  signal?: AbortSignal,
): AsyncGenerator<AgentEvent, void, unknown> {
  const response = await authenticatedFetch(`${API_BASE}/agent/stream`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(authState.accessToken ? { Authorization: `Bearer ${authState.accessToken}` } : {}),
    },
    body: JSON.stringify({ message, ...(conversationId ? { conversationId } : {}) }),
    signal,
  });

  if (!response.ok || !response.body) {
    const errorBody = await response.text();
    throw new Error(`Stream failed: ${response.status} ${errorBody}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? ''; // keep incomplete line in buffer

      for (const line of lines) {
        if (line.startsWith('data: ')) {
          try {
            const data = JSON.parse(line.slice(6));
            yield data;
          } catch {
            // ignore malformed lines
          }
        }
      }
    }
  } finally {
    if (signal?.aborted) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

interface AgentEvent {
  type:
    | 'thinking'
    | 'tool_call'
    | 'tool_result'
    | 'clarification'
    | 'confirmation'
    | 'response'
    | 'error';
  content?: string;
  toolName?: string;
  toolInput?: unknown;
  toolOutput?: unknown;
  requiresConfirmation?: boolean;
  confirmationId?: string;
}

export async function createConversation(title?: string) {
  const response = await authenticatedFetch(`${API_BASE}/agent/conversations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  });
  return response.json();
}

export async function listConversations() {
  const response = await authenticatedFetch(`${API_BASE}/agent/conversations`);
  return response.json();
}

export async function getConversation(conversationId: string) {
  const response = await authenticatedFetch(
    `${API_BASE}/agent/conversations/${conversationId}`,
  );
  return response.json();
}
