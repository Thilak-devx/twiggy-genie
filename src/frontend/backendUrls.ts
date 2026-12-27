export type BackendUrlEnvironment = {
  VITE_API_BASE_URL?: string;
  VITE_MCP_URL?: string;
};

function resolveEndpoint(value: string | undefined, endpoint: '/api' | '/mcp', variableName: string, requireHttps: boolean): string {
  const configured = value?.trim();
  if (!configured) return endpoint;

  if (configured.startsWith('/')) {
    const normalized = configured.replace(/\/+$/, '') || '/';
    if (normalized !== endpoint || configured.startsWith('//') || /[?#]/.test(configured)) {
      throw new Error(`${variableName} must be a same-origin ${endpoint} path or an absolute HTTP(S) URL ending in ${endpoint}.`);
    }
    return endpoint;
  }

  let parsed: URL;
  try {
    parsed = new URL(configured);
  } catch {
    throw new Error(`${variableName} must be a same-origin ${endpoint} path or an absolute HTTP(S) URL ending in ${endpoint}.`);
  }

  const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
  if (
    !['http:', 'https:'].includes(parsed.protocol) ||
    (requireHttps && parsed.protocol !== 'https:') ||
    !parsed.hostname ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    pathname !== endpoint
  ) {
    throw new Error(`${variableName} must be an absolute HTTP(S) URL to the exact ${endpoint} endpoint, without credentials, query, or fragment.`);
  }

  return `${parsed.origin}${endpoint}`;
}

export function resolveBackendUrls(
  env: BackendUrlEnvironment = {},
  requireHttps = false,
): { apiBase: string; mcpBase: string } {
  return {
    apiBase: resolveEndpoint(env.VITE_API_BASE_URL, '/api', 'VITE_API_BASE_URL', requireHttps),
    mcpBase: resolveEndpoint(env.VITE_MCP_URL, '/mcp', 'VITE_MCP_URL', requireHttps),
  };
}

export function resolveDevProxyTarget(value?: string): string {
  const configured = value?.trim() || 'http://localhost:3000';
  let parsed: URL;
  try {
    parsed = new URL(configured);
  } catch {
    throw new Error('VITE_DEV_BACKEND_URL must be an HTTP(S) backend origin.');
  }
  if (
    !['http:', 'https:'].includes(parsed.protocol) ||
    !parsed.hostname ||
    parsed.username ||
    parsed.password ||
    (parsed.pathname !== '/' && parsed.pathname !== '') ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error('VITE_DEV_BACKEND_URL must be an HTTP(S) backend origin without credentials, path, query, or fragment.');
  }
  return parsed.origin;
}
