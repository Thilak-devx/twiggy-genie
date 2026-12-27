import { describe, expect, it } from 'vitest';
import { resolveBackendUrls, resolveDevProxyTarget } from '../src/frontend/backendUrls';

describe('frontend backend URL configuration', () => {
  it('keeps local same-origin API and MCP paths by default', () => {
    expect(resolveBackendUrls()).toEqual({ apiBase: '/api', mcpBase: '/mcp' });
    expect(resolveDevProxyTarget()).toBe('http://localhost:3000');
  });

  it('accepts separately configured public API and MCP endpoints', () => {
    expect(resolveBackendUrls({
      VITE_API_BASE_URL: 'https://api.demo.example/api/',
      VITE_MCP_URL: 'https://mcp.demo.example/mcp',
    })).toEqual({
      apiBase: 'https://api.demo.example/api',
      mcpBase: 'https://mcp.demo.example/mcp',
    });
  });

  it('requires HTTPS for absolute production backend endpoints', () => {
    expect(() => resolveBackendUrls({
      VITE_API_BASE_URL: 'http://api.demo.example/api',
      VITE_MCP_URL: 'https://mcp.demo.example/mcp',
    }, true)).toThrow(/VITE_API_BASE_URL/);
  });

  it.each([
    ['wrong API path', { VITE_API_BASE_URL: 'https://api.demo.example/v1' }],
    ['wrong MCP path', { VITE_MCP_URL: 'https://api.demo.example/api' }],
    ['HTTP protocol-relative URL', { VITE_MCP_URL: '//api.demo.example/mcp' }],
    ['credentials in endpoint', { VITE_API_BASE_URL: 'https://user:pass@api.demo.example/api' }],
    ['query string in endpoint', { VITE_MCP_URL: 'https://api.demo.example/mcp?token=x' }],
  ])('rejects %s', (_label, env) => {
    expect(() => resolveBackendUrls(env)).toThrow();
  });

  it('accepts an explicit local Vite proxy backend origin', () => {
    expect(resolveDevProxyTarget('http://127.0.0.1:3400')).toBe('http://127.0.0.1:3400');
  });

  it('rejects a Vite proxy target with a path or credentials', () => {
    expect(() => resolveDevProxyTarget('http://localhost:3000/api')).toThrow();
    expect(() => resolveDevProxyTarget('http://user:pass@localhost:3000')).toThrow();
  });
});
