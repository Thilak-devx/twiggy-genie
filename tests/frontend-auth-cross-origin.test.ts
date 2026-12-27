import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearAuth, loginUser, logout, refreshAccessToken, registerUser } from '../src/frontend/api';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('frontend cross-origin authentication requests', () => {
  afterEach(() => {
    clearAuth();
    vi.unstubAllGlobals();
  });

  it('includes cookies on registration and login requests', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({
      user: { id: 'user-1', email: 'demo@example.test' },
      accessToken: 'test-access-token',
    }, 201));
    vi.stubGlobal('fetch', fetchMock);

    await registerUser({ email: 'demo@example.test', password: 'password123' });
    await loginUser({ email: 'demo@example.test', password: 'password123' });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/auth/register');
    expect(fetchMock.mock.calls[0][1]?.credentials).toBe('include');
    expect(fetchMock.mock.calls[1][0]).toBe('/api/auth/login');
    expect(fetchMock.mock.calls[1][1]?.credentials).toBe('include');
  });

  it('includes cookies on refresh and logout requests', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/auth/refresh')) return jsonResponse({ accessToken: 'refreshed-token' });
      return jsonResponse({ success: true });
    });
    vi.stubGlobal('fetch', fetchMock);

    await refreshAccessToken();
    await logout();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/auth/refresh');
    expect(fetchMock.mock.calls[0][1]?.credentials).toBe('include');
    expect(fetchMock.mock.calls[1][0]).toBe('/api/auth/logout');
    expect(fetchMock.mock.calls[1][1]?.credentials).toBe('include');
  });
});
