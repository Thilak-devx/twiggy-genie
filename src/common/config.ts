const DEVELOPMENT_JWT_SECRET = 'dev-secret-change-in-production-min-32-chars-long';

export type DatabaseProvider = 'sqlite' | 'postgresql';
export type RefreshCookieSameSite = 'lax' | 'strict' | 'none';

export function getCorsOrigin(env: NodeJS.ProcessEnv = process.env): string {
  return env.CORS_ORIGIN?.trim() || 'http://localhost:5173';
}

export function getRefreshCookieOptions(env: NodeJS.ProcessEnv = process.env): {
  httpOnly: true;
  secure: boolean;
  sameSite: RefreshCookieSameSite;
  path: '/';
  maxAge: number;
} {
  const isProduction = env.NODE_ENV === 'production';
  const configured = env.COOKIE_SAME_SITE?.trim().toLowerCase();
  const sameSite = (configured || (isProduction ? 'none' : 'lax')) as RefreshCookieSameSite;
  if (!['lax', 'strict', 'none'].includes(sameSite)) {
    throw new Error('COOKIE_SAME_SITE must be lax, strict, or none.');
  }
  if (isProduction && sameSite !== 'none') {
    throw new Error('Production requires COOKIE_SAME_SITE=none for cross-origin refresh cookies.');
  }
  if (!isProduction && sameSite === 'none') {
    throw new Error('COOKIE_SAME_SITE=none requires production HTTPS Secure cookies.');
  }
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite,
    path: '/',
    maxAge: 7 * 24 * 60 * 60,
  };
}

/**
 * Select a Prisma datasource explicitly. Development defaults to SQLite for
 * compatibility with the existing local/test workflow; production must opt in
 * to PostgreSQL and can never silently use the SQLite client.
 */
export function getDatabaseProvider(env: NodeJS.ProcessEnv = process.env): DatabaseProvider {
  const configured = env.DATABASE_PROVIDER?.trim().toLowerCase();
  if (!configured) {
    if (env.NODE_ENV === 'production') {
      throw new Error('Production requires DATABASE_PROVIDER=postgresql.');
    }
    return 'sqlite';
  }

  if (configured === 'sqlite') {
    if (env.NODE_ENV === 'production') {
      throw new Error('Production requires DATABASE_PROVIDER=postgresql; SQLite is development/test only.');
    }
    return 'sqlite';
  }

  if (configured === 'postgresql') return 'postgresql';
  throw new Error('DATABASE_PROVIDER must be either sqlite or postgresql.');
}

function isPostgresUrl(value: string | undefined): boolean {
  if (!value?.trim()) return false;
  try {
    const parsed = new URL(value);
    return ['postgres:', 'postgresql:'].includes(parsed.protocol)
      && Boolean(parsed.hostname)
      && parsed.pathname.length > 1;
  } catch {
    return false;
  }
}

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
  getRefreshCookieOptions(env);
  const databaseProvider = getDatabaseProvider(env);
  if (!env.DATABASE_URL?.trim()) {
    throw new Error('Production requires DATABASE_URL.');
  }
  if (databaseProvider !== 'postgresql' || !isPostgresUrl(env.DATABASE_URL)) {
    throw new Error('Production DATABASE_URL must be a valid PostgreSQL connection URL.');
  }
  if (!isPostgresUrl(env.DIRECT_URL)) {
    throw new Error('Production requires DIRECT_URL to be a valid direct PostgreSQL migration connection URL.');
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
