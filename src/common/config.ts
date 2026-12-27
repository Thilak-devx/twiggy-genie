const DEVELOPMENT_JWT_SECRET = 'dev-secret-change-in-production-min-32-chars-long';

function isProductionSecret(secret: string | undefined): secret is string {
  return Boolean(
    secret &&
    secret.length >= 32 &&
    !/(your-|change-in-production|dev-secret|changeme|example)/i.test(secret),
  );
}

export function getJwtSecretText(env: NodeJS.ProcessEnv = process.env): string {
  const secret = env.JWT_SECRET;
  if (env.NODE_ENV === 'production' && !isProductionSecret(secret)) {
    throw new Error('Production requires a non-placeholder JWT_SECRET with at least 32 characters.');
  }
  return secret || DEVELOPMENT_JWT_SECRET;
}

export function validateProductionEnvironment(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV !== 'production') return;

  getJwtSecretText(env);
  if (!env.DATABASE_URL?.trim()) {
    throw new Error('Production requires DATABASE_URL.');
  }

  const configuredOrigin = env.CORS_ORIGIN?.trim();
  if (!configuredOrigin || configuredOrigin === '*') {
    throw new Error('Production requires a specific CORS_ORIGIN.');
  }
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(configuredOrigin);
  } catch {
    throw new Error('CORS_ORIGIN must be a valid HTTP or HTTPS origin.');
  }
  if (
    !['http:', 'https:'].includes(parsedOrigin.protocol) ||
    parsedOrigin.origin !== configuredOrigin
  ) {
    throw new Error('CORS_ORIGIN must contain only one HTTP or HTTPS origin.');
  }

  const provider = (env.AI_PROVIDER || 'groq').trim().toLowerCase();
  if (provider === 'mock') return;
  if (provider !== 'groq') {
    throw new Error('AI_PROVIDER must be groq for live AI or mock for deterministic local demo responses.');
  }

  if (!env.AI_API_KEY?.trim()) {
    throw new Error('Live AI requires AI_API_KEY. Set it in the deployment secret manager; its value is never logged.');
  }

  const mcpServerUrl = env.MCP_SERVER_URL?.trim();
  if (!mcpServerUrl) {
    throw new Error('Live AI requires MCP_SERVER_URL. Set it to a reachable HTTP(S) URL ending in /mcp.');
  }
  try {
    const parsedMcpUrl = new URL(mcpServerUrl);
    if (
      !['http:', 'https:'].includes(parsedMcpUrl.protocol) ||
      parsedMcpUrl.pathname !== '/mcp' ||
      parsedMcpUrl.search ||
      parsedMcpUrl.hash ||
      parsedMcpUrl.username ||
      parsedMcpUrl.password
    ) {
      throw new Error();
    }
  } catch {
    throw new Error('MCP_SERVER_URL must be a valid HTTP(S) URL to the application /mcp endpoint, without credentials or query parameters.');
  }

  if (env.AI_MODEL !== undefined && !env.AI_MODEL.trim()) {
    throw new Error('AI_MODEL must be non-empty when configured.');
  }
}
