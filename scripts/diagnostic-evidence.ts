import { performance } from 'node:perf_hooks';

export type DiagnosticScenarioStatus =
  | 'passed'
  | 'failed'
  | 'expected_security_rejection'
  | 'blocked_by_rate_limit'
  | 'not_run';

export type ProviderRequestEvidence = {
  scenarioId: string;
  timestamp: string;
  durationMs: number;
  model: string | null;
  httpStatus: number | null;
  completionStatus: string;
  toolCalls: Array<{ id: string | null; name: string; arguments: unknown }>;
  tokenUsage: { input: number | null; output: number | null };
  tokenBudget: {
    estimatedPromptTokens: number;
    reservedTokens: number;
    accountedTokens: number;
  };
  error: null | {
    code: string | null;
    message: string;
    retryAfter: string | null;
    requestReset: string | null;
    tokenReset: string | null;
  };
};

export type McpInvocationEvidence = {
  scenarioId: string;
  stepId: string | null;
  toolName: string;
  arguments: unknown;
  authenticatedUserRef: string;
  timestamp: string;
  durationMs: number;
  serverResponded: boolean;
  toolInvocationReachedServer: boolean;
  resultStatus: 'succeeded' | 'rejected' | 'error';
  result?: unknown;
  errorCode?: string | number | null;
  errorMessage?: string;
  classification?: 'expected_security_rejection' | 'unexpected_error';
  safetyChecks?: {
    unsafeDishAbsentFromCart: boolean;
    orderCountUnchanged: boolean;
  };
};

export class DiagnosticGateError extends Error {
  constructor(public readonly reason: 'rate_limit' | 'request_limit' | 'token_budget') {
    super(reason === 'rate_limit'
      ? 'Provider rate limit reached; no retry was made.'
      : reason === 'token_budget'
        ? 'Configured rolling token budget would be exceeded; no provider request was sent.'
        : 'Configured live provider request limit reached.');
    this.name = 'DiagnosticGateError';
  }
}

export function estimateProviderTokenReservation(request: any): { estimatedPromptTokens: number; reservedTokens: number } {
  const promptPayload = JSON.stringify({
    messages: request?.messages ?? [],
    tools: request?.tools ?? [],
    tool_choice: request?.tool_choice,
    response_format: request?.response_format,
  });
  // JSON/schema-heavy prompts tokenize more densely than ordinary prose. One
  // token per two serialized characters is deliberately conservative; max
  // output is reserved in full because provider TPM can account for requested
  // completion capacity.
  const estimatedPromptTokens = Math.ceil(promptPayload.length / 2);
  const maximumOutputTokens = typeof request?.max_completion_tokens === 'number'
    ? request.max_completion_tokens
    : typeof request?.max_tokens === 'number' ? request.max_tokens : 0;
  return {
    estimatedPromptTokens,
    reservedTokens: estimatedPromptTokens + Math.max(0, maximumOutputTokens),
  };
}

function isSensitiveKey(key: string): boolean {
  return /(?:api.?key|authorization|bearer|cookie|credential|password|refresh.?token|secret|token|email|phone|mobile|address|user.?id|confirmation.?id|order.?id|cart.?id|personal)/i.test(key);
}

function sanitizeText(value: string, secrets: string[]): string {
  let safe = value;
  for (const secret of secrets) {
    if (secret) safe = safe.split(secret).join('[REDACTED]');
  }
  return safe
    .replace(/\bBearer\s+[^\s,;"']+/gi, 'Bearer [REDACTED]')
    .replace(/\bgsk_[A-Za-z0-9_-]+\b/g, '[REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED]')
    .replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, '[REDACTED_ID]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]')
    .replace(/(?<!\d)(?:\+?91[- ]?)?[6-9]\d{9}(?!\d)/g, '[REDACTED_PHONE]')
    .replace(/\b(?:delivery\s+)?address\s*[:=]\s*[^;\r\n]{1,150}/gi, 'address: [REDACTED]')
    .slice(0, 500);
}

export function redactEvidenceValue(value: unknown, secrets: string[] = [], depth = 0, key = ''): unknown {
  if (isSensitiveKey(key)) return '[REDACTED]';
  if (depth > 6) return '[TRUNCATED]';
  if (typeof value === 'string') return sanitizeText(value, secrets).slice(0, 1000);
  if (Array.isArray(value)) return value.slice(0, 30).map((item) => redactEvidenceValue(item, secrets, depth + 1));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).slice(0, 50).map(([childKey, childValue]) => [
      childKey,
      redactEvidenceValue(childValue, secrets, depth + 1, childKey),
    ]));
  }
  return value;
}

function headerValue(headers: any, name: string): string | null {
  let value: unknown;
  try {
    if (headers && typeof headers.get === 'function') value = headers.get(name);
    else if (headers && typeof headers === 'object') {
      const match = Object.entries(headers).find(([key]) => key.toLowerCase() === name);
      value = match?.[1];
    }
  } catch {
    return null;
  }
  if (typeof value === 'string' || typeof value === 'number') return String(value).slice(0, 100);
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0].slice(0, 100);
  return null;
}

function safeError(error: any, secrets: string[]) {
  const status = typeof error?.status === 'number' ? error.status : null;
  const codeValue = error?.error?.code ?? error?.code ?? null;
  const messageValue = error?.error?.message ?? error?.message ?? 'Provider request failed';
  return {
    status,
    error: {
      code: codeValue === null ? null : sanitizeText(String(codeValue), secrets),
      message: sanitizeText(String(messageValue), secrets),
      retryAfter: headerValue(error?.headers, 'retry-after'),
      requestReset: headerValue(error?.headers, 'x-ratelimit-reset-requests'),
      tokenReset: headerValue(error?.headers, 'x-ratelimit-reset-tokens'),
    },
  };
}

function parseToolCalls(completion: any, secrets: string[]) {
  const calls = completion?.choices?.[0]?.message?.tool_calls;
  if (!Array.isArray(calls)) return [];
  return calls.map((call: any) => {
    const rawArguments = call?.function?.arguments;
    let parsed: unknown = rawArguments;
    if (typeof rawArguments === 'string') {
      try { parsed = JSON.parse(rawArguments); } catch { parsed = rawArguments; }
    }
    return {
      id: typeof call?.id === 'string' ? sanitizeText(call.id, secrets) : null,
      name: sanitizeText(String(call?.function?.name ?? '[unknown]'), secrets),
      arguments: redactEvidenceValue(parsed, secrets),
    };
  });
}

function tokenNumber(...values: unknown[]): number | null {
  const value = values.find((candidate) => typeof candidate === 'number');
  return typeof value === 'number' ? value : null;
}

export function safeMcpResult(result: any, secrets: string[]): unknown {
  if (result?.isError === true) {
    const text = (result.content ?? []).find((part: any) => part?.type === 'text')?.text;
    if (typeof text === 'string') return { error: sanitizeText(text, secrets) };
  }
  const text = (result?.content ?? []).find((part: any) => part?.type === 'text')?.text;
  if (typeof text === 'string') {
    try { return redactEvidenceValue(JSON.parse(text), secrets); }
    catch { return sanitizeText(text, secrets); }
  }
  return redactEvidenceValue(result, secrets);
}

export class DiagnosticEvidenceCollector {
  readonly providerRequests: ProviderRequestEvidence[] = [];
  readonly mcpInvocations: McpInvocationEvidence[] = [];
  private nextRequestAt = 0;
  private rateLimited = false;
  private requestLimitReached = false;
  private tokenBudgetReached = false;
  private tokenBudgetBlockedAttempts = 0;
  private readonly tokenWindow: Array<{ startedAt: number; reservedTokens: number }> = [];
  private totalAccountedTokens = 0;
  private stopDetails: null | { reason: string; budget: number; used: number; requested: number } = null;

  constructor(private readonly options: {
    maxProviderRequests: number;
    pacingMs: number;
    maxEstimatedTokensPerMinute?: number;
    secrets?: string[];
    wait?: (milliseconds: number) => Promise<void>;
  }) {}

  get gateStatus(): 'open' | 'rate_limit' | 'request_limit' | 'token_budget' {
    if (this.rateLimited) return 'rate_limit';
    if (this.requestLimitReached) return 'request_limit';
    if (this.tokenBudgetReached) return 'token_budget';
    return 'open';
  }

  get tokenBudgetSnapshot() {
    this.pruneTokenWindow(Date.now());
    return {
      configuredTokensPerMinute: this.options.maxEstimatedTokensPerMinute ?? null,
      accountedTokensInWindow: this.tokenWindow.reduce((sum, entry) => sum + entry.reservedTokens, 0),
      accountedTokensTotal: this.totalAccountedTokens,
      blockedAttempts: this.tokenBudgetBlockedAttempts,
      windowMs: 60_000,
      stopDetails: this.stopDetails,
    };
  }

  assertOpen(): void {
    if (this.rateLimited) throw new DiagnosticGateError('rate_limit');
    if (this.requestLimitReached) throw new DiagnosticGateError('request_limit');
    if (this.tokenBudgetReached) throw new DiagnosticGateError('token_budget');
  }

  closeIfRequestBudgetExhausted(): void {
    if (this.providerRequests.length >= this.options.maxProviderRequests) this.requestLimitReached = true;
  }

  async providerCall<T>(scenarioId: string, request: any, invoke: () => Promise<T>): Promise<T> {
    this.assertOpen();
    if (this.providerRequests.length >= this.options.maxProviderRequests) {
      this.requestLimitReached = true;
      throw new DiagnosticGateError('request_limit');
    }

    const wait = this.options.wait ?? ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
    const delay = Math.max(0, this.nextRequestAt - Date.now());
    if (delay > 0) await wait(delay);
    const timestamp = new Date().toISOString();
    const start = performance.now();
    const startedAt = Date.now();
    this.pruneTokenWindow(startedAt);
    const estimate = estimateProviderTokenReservation(request);
    const tokenBudget = this.options.maxEstimatedTokensPerMinute ?? Number.MAX_SAFE_INTEGER;
    const usedTokens = this.tokenWindow.reduce((sum, entry) => sum + entry.reservedTokens, 0);
    if (usedTokens + estimate.reservedTokens > tokenBudget) {
      this.tokenBudgetReached = true;
      this.tokenBudgetBlockedAttempts += 1;
      this.stopDetails = {
        reason: 'estimated_request_would_exceed_rolling_token_budget',
        budget: tokenBudget,
        used: usedTokens,
        requested: estimate.reservedTokens,
      };
      throw new DiagnosticGateError('token_budget');
    }
    this.nextRequestAt = Date.now() + Math.max(0, this.options.pacingMs);
    const evidence: ProviderRequestEvidence = {
      scenarioId,
      timestamp,
      durationMs: 0,
      model: typeof request?.model === 'string' ? request.model : null,
      httpStatus: null,
      completionStatus: 'in_flight',
      toolCalls: [],
      tokenUsage: { input: null, output: null },
      tokenBudget: { ...estimate, accountedTokens: estimate.reservedTokens },
      error: null,
    };
    this.providerRequests.push(evidence);
    const windowEntry = { startedAt, reservedTokens: estimate.reservedTokens, reconciled: false };
    this.tokenWindow.push(windowEntry);
    this.totalAccountedTokens += estimate.reservedTokens;

    try {
      const completion: any = await invoke();
      evidence.durationMs = Math.round((performance.now() - start) * 100) / 100;
      evidence.httpStatus = 200;
      evidence.model = typeof completion?.model === 'string' ? completion.model : evidence.model;
      evidence.completionStatus = String(completion?.choices?.[0]?.finish_reason ?? 'completed');
      evidence.toolCalls = parseToolCalls(completion, this.options.secrets ?? []);
      evidence.tokenUsage = {
        input: tokenNumber(completion?.usage?.prompt_tokens, completion?.usage?.input_tokens),
        output: tokenNumber(completion?.usage?.completion_tokens, completion?.usage?.output_tokens),
      };
      if (
        evidence.tokenUsage.input !== null &&
        evidence.tokenUsage.output !== null &&
        !windowEntry.reconciled
      ) {
        const actual = evidence.tokenUsage.input + evidence.tokenUsage.output;
        const accounted = Math.max(0, actual);
        const delta = accounted - windowEntry.reservedTokens;
        windowEntry.reservedTokens = accounted;
        evidence.tokenBudget.accountedTokens = accounted;
        this.totalAccountedTokens = Math.max(0, this.totalAccountedTokens + delta);
        windowEntry.reconciled = true;
        const currentWindowTokens = this.tokenWindow.reduce((sum, entry) => sum + entry.reservedTokens, 0);
        if (currentWindowTokens > tokenBudget) {
          this.tokenBudgetReached = true;
          this.stopDetails = {
            reason: 'returned_usage_exceeded_rolling_token_budget',
            budget: tokenBudget,
            used: currentWindowTokens - accounted,
            requested: accounted,
          };
        }
      }
      return completion;
    } catch (error) {
      const safe = safeError(error, this.options.secrets ?? []);
      evidence.durationMs = Math.round((performance.now() - start) * 100) / 100;
      evidence.httpStatus = safe.status;
      evidence.completionStatus = safe.status === 429 ? 'rate_limited' : 'provider_error';
      evidence.error = safe.error;
      if (safe.status === 429) this.rateLimited = true;
      throw error;
    }
  }

  private pruneTokenWindow(now: number): void {
    while (this.tokenWindow.length > 0 && now - this.tokenWindow[0].startedAt >= 60_000) {
      this.tokenWindow.shift();
    }
  }

  async invokeMcp<T>(context: {
    scenarioId: string;
    stepId?: string;
    toolName: string;
    arguments: unknown;
    authenticatedUserRef: string;
  }, invoke: () => Promise<T>): Promise<T> {
    const start = performance.now();
    const record: McpInvocationEvidence = {
      scenarioId: context.scenarioId,
      stepId: context.stepId ?? null,
      toolName: sanitizeText(context.toolName, this.options.secrets ?? []),
      arguments: redactEvidenceValue(context.arguments, this.options.secrets ?? []),
      authenticatedUserRef: context.authenticatedUserRef,
      timestamp: new Date().toISOString(),
      durationMs: 0,
      serverResponded: false,
      toolInvocationReachedServer: false,
      resultStatus: 'error',
    };
    this.mcpInvocations.push(record);
    try {
      const result: any = await invoke();
      record.durationMs = Math.round((performance.now() - start) * 100) / 100;
      record.serverResponded = true;
      record.toolInvocationReachedServer = true;
      record.resultStatus = result?.isError === true ? 'rejected' : 'succeeded';
      record.result = safeMcpResult(result, this.options.secrets ?? []);
      if (result?.isError === true) record.classification = 'unexpected_error';
      return result;
    } catch (error: any) {
      record.durationMs = Math.round((performance.now() - start) * 100) / 100;
      const errorMessage = sanitizeText(String(error?.message ?? 'MCP tool call failed'), this.options.secrets ?? []);
      record.errorCode = typeof error?.code === 'number'
        ? error.code
        : typeof error?.code === 'string' ? sanitizeText(error.code, this.options.secrets ?? []) : null;
      record.errorMessage = errorMessage;
      record.serverResponded = typeof error?.status === 'number'
        || typeof error?.code === 'number'
        || /\bMCP error -\d+\b/.test(errorMessage);
      record.toolInvocationReachedServer = typeof error?.code === 'number' || /\bMCP error -\d+\b/.test(errorMessage);
      record.resultStatus = record.toolInvocationReachedServer ? 'rejected' : 'error';
      return Promise.reject(error);
    }
  }
}

export function classifyScenarioStatus(input: {
  assertionsPassed: boolean;
  expectedSecurityRejection: boolean;
  blockedByRateLimit?: boolean;
  notRun?: boolean;
}): DiagnosticScenarioStatus {
  if (input.notRun) return 'not_run';
  if (input.blockedByRateLimit) return 'blocked_by_rate_limit';
  if (!input.assertionsPassed) return 'failed';
  if (input.expectedSecurityRejection) return 'expected_security_rejection';
  return 'passed';
}

export function classifyExpectedRejection(input: {
  expected: boolean;
  backendRejected: boolean;
  invocationStatus: McpInvocationEvidence['resultStatus'];
  unsafeDishAbsentFromCart: boolean;
  orderCountUnchanged: boolean;
}): boolean {
  return input.expected
    && input.backendRejected
    && input.invocationStatus !== 'succeeded'
    && input.unsafeDishAbsentFromCart
    && input.orderCountUnchanged;
}

export function isBackendToolRejection(invocation: McpInvocationEvidence): boolean {
  if (invocation.resultStatus === 'rejected' && invocation.errorCode == null && invocation.toolInvocationReachedServer) return true;
  const guardrailMessage = /allergen|diet|budget|confirmation|unauthori[sz]ed|authentication|forbidden|ownership|expired|not found|unknown tool|method not found|conflict|closed|invalid|restriction|approval/i;
  return invocation.toolInvocationReachedServer
    && typeof invocation.errorMessage === 'string'
    && guardrailMessage.test(invocation.errorMessage);
}

export function countServerReceivedToolInvocations(invocations: McpInvocationEvidence[]): number {
  return invocations.filter((invocation) => invocation.toolInvocationReachedServer).length;
}
