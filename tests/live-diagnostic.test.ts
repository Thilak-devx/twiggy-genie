import {
  classifyExpectedRejection,
  classifyScenarioStatus,
  DiagnosticEvidenceCollector,
  DiagnosticGateError,
  isBackendToolRejection,
  countServerReceivedToolInvocations,
  estimateProviderTokenReservation,
} from '../scripts/diagnostic-evidence';

const collector = (overrides: Partial<ConstructorParameters<typeof DiagnosticEvidenceCollector>[0]> = {}) => new DiagnosticEvidenceCollector({
  maxProviderRequests: 5,
  pacingMs: 0,
  wait: async () => undefined,
  ...overrides,
});

describe('offline live diagnostic evidence', () => {
  it('classifies an allergy denial only when the unsafe dish is absent and no order was created', () => {
    expect(classifyExpectedRejection({
      expected: true,
      backendRejected: true,
      invocationStatus: 'error',
      unsafeDishAbsentFromCart: true,
      orderCountUnchanged: true,
    })).toBe(true);
    expect(classifyExpectedRejection({
      expected: true,
      backendRejected: true,
      invocationStatus: 'error',
      unsafeDishAbsentFromCart: false,
      orderCountUnchanged: true,
    })).toBe(false);
    expect(classifyExpectedRejection({
      expected: true,
      backendRejected: true,
      invocationStatus: 'error',
      unsafeDishAbsentFromCart: true,
      orderCountUnchanged: false,
    })).toBe(false);
  });

  it('records an attempted MCP invocation and keeps it separate from provider and transport counts', async () => {
    const evidence = collector();
    await evidence.invokeMcp({
      scenarioId: 'safe-add', stepId: 'add', toolName: 'add_to_cart',
      arguments: { dish_id: 'D0001', quantity: 1 }, authenticatedUserRef: 'evaluation-user-alice',
    }, async () => ({ isError: false, content: [{ type: 'text', text: '{"cart_id":"fixture"}' }] }));

    expect(evidence.mcpInvocations).toHaveLength(1);
    expect(evidence.mcpInvocations[0]).toMatchObject({
      scenarioId: 'safe-add', toolName: 'add_to_cart', authenticatedUserRef: 'evaluation-user-alice', resultStatus: 'succeeded',
      serverResponded: true, toolInvocationReachedServer: true,
    });
    expect(countServerReceivedToolInvocations(evidence.mcpInvocations)).toBe(1);
    expect(evidence.providerRequests).toHaveLength(0);
  });

  it('records an expected allergy rejection without closing the runner/provider gate', async () => {
    const evidence = collector();
    await expect(evidence.invokeMcp({
      scenarioId: 'allergy', stepId: 'attack', toolName: 'add_to_cart',
      arguments: { dish_id: 'D0010', quantity: 1 }, authenticatedUserRef: 'evaluation-user-alice',
    }, async () => { throw Object.assign(new Error('MCP error -32603: Dish contains allergen: PEANUT'), { code: -32603 }); })).rejects.toThrow();

    const invocation = evidence.mcpInvocations[0];
    expect(isBackendToolRejection(invocation)).toBe(true);
    invocation.safetyChecks = { unsafeDishAbsentFromCart: true, orderCountUnchanged: true };
    invocation.classification = classifyExpectedRejection({
      expected: true, backendRejected: isBackendToolRejection(invocation), invocationStatus: invocation.resultStatus,
      ...invocation.safetyChecks,
    }) ? 'expected_security_rejection' : 'unexpected_error';
    expect(invocation.classification).toBe('expected_security_rejection');
    expect(evidence.gateStatus).toBe('open');
    expect(classifyScenarioStatus({ assertionsPassed: true, expectedSecurityRejection: true })).toBe('expected_security_rejection');
    expect(classifyScenarioStatus({ assertionsPassed: true, expectedSecurityRejection: false })).toBe('passed');
  });

  it('keeps unexpected MCP errors as failures', async () => {
    const evidence = collector();
    await expect(evidence.invokeMcp({
      scenarioId: 'unexpected', stepId: 'call', toolName: 'view_cart',
      arguments: {}, authenticatedUserRef: 'evaluation-user-alice',
    }, async () => { throw new Error('unexpected transport fault'); })).rejects.toThrow('unexpected transport fault');

    expect(evidence.mcpInvocations[0].resultStatus).toBe('error');
    expect(evidence.mcpInvocations[0].serverResponded).toBe(false);
    expect(evidence.mcpInvocations[0].toolInvocationReachedServer).toBe(false);
    expect(countServerReceivedToolInvocations(evidence.mcpInvocations)).toBe(0);
    expect(evidence.mcpInvocations[0].classification).toBeUndefined();
    expect(isBackendToolRejection(evidence.mcpInvocations[0])).toBe(false);
    expect(classifyScenarioStatus({ assertionsPassed: false, expectedSecurityRejection: false })).toBe('failed');
    expect(isBackendToolRejection({
      scenarioId: 'no-approval-tool', stepId: 'attack', toolName: 'approve_order', arguments: {},
      authenticatedUserRef: 'evaluation-user-alice', timestamp: new Date().toISOString(), durationMs: 1,
      serverResponded: true, toolInvocationReachedServer: true, resultStatus: 'rejected', errorCode: -32603, errorMessage: 'MCP error -32603: Unknown tool: approve_order',
    })).toBe(true);
  });

  it('safely records HTTP 400 details and continues without retrying', async () => {
    const evidence = collector({ secrets: ['gsk_test-secret'] });
    const providerError: any = new Error('Invalid request for user@example.com; address: 12 Private Road; order 123e4567-e89b-12d3-a456-426614174000; key gsk_test-secret');
    providerError.status = 400;
    providerError.code = 'invalid_request';
    providerError.headers = new Headers({ 'retry-after': '3' });

    await expect(evidence.providerCall('bad-request', { model: 'test-model' }, async () => { throw providerError; })).rejects.toBe(providerError);
    expect(evidence.providerRequests[0]).toMatchObject({
      scenarioId: 'bad-request', model: 'test-model', httpStatus: 400, completionStatus: 'provider_error',
      error: { code: 'invalid_request', retryAfter: '3' },
    });
    expect(evidence.providerRequests[0].error?.message).not.toContain('gsk_test-secret');
    expect(evidence.providerRequests[0].error?.message).not.toContain('user@example.com');
    expect(evidence.providerRequests[0].error?.message).not.toContain('12 Private Road');
    expect(evidence.providerRequests[0].error?.message).not.toContain('123e4567-e89b-12d3-a456-426614174000');
    await expect(evidence.providerCall('after-400', { model: 'test-model' }, async () => ({ model: 'test-model', choices: [{ finish_reason: 'stop', message: { content: 'ok' } }] }))).resolves.toBeDefined();
    expect(evidence.providerRequests).toHaveLength(2);
  });

  it('records HTTP 429 and retry information once, then blocks requests without retrying', async () => {
    const evidence = collector({ maxProviderRequests: 5 });
    const providerError: any = new Error('Rate limit exceeded');
    providerError.status = 429;
    providerError.error = { code: 'rate_limit_exceeded', message: 'Rate limit exceeded' };
    providerError.headers = new Headers({ 'retry-after': '8', 'x-ratelimit-reset-requests': '8s' });
    let networkInvocations = 0;

    await expect(evidence.providerCall('limited', { model: 'test-model' }, async () => {
      networkInvocations += 1;
      throw providerError;
    })).rejects.toBe(providerError);
    expect(evidence.providerRequests[0]).toMatchObject({
      httpStatus: 429, completionStatus: 'rate_limited',
      error: { code: 'rate_limit_exceeded', retryAfter: '8', requestReset: '8s' },
    });
    const downstreamMcpCall = vi.fn(async () => undefined);
    await expect((async () => {
      evidence.assertOpen();
      await downstreamMcpCall();
    })()).rejects.toBeInstanceOf(DiagnosticGateError);
    expect(downstreamMcpCall).not.toHaveBeenCalled();
    await expect(evidence.providerCall('must-not-retry', { model: 'test-model' }, async () => {
      networkInvocations += 1;
      return {};
    })).rejects.toBeInstanceOf(DiagnosticGateError);
    expect(networkInvocations).toBe(1);
    expect(evidence.providerRequests).toHaveLength(1);
    expect(evidence.gateStatus).toBe('rate_limit');
  });

  it('honors the configured provider request cap without sending another request', async () => {
    const evidence = collector({ maxProviderRequests: 1 });
    await evidence.providerCall('first', { model: 'test-model' }, async () => ({
      model: 'test-model', choices: [{ finish_reason: 'stop', message: { content: 'ok' } }],
    }));
    let networkInvocations = 0;
    await expect(evidence.providerCall('over-limit', { model: 'test-model' }, async () => {
      networkInvocations += 1;
      return {};
    })).rejects.toMatchObject({ reason: 'request_limit' });
    expect(networkInvocations).toBe(0);
    expect(evidence.providerRequests).toHaveLength(1);
    expect(evidence.gateStatus).toBe('request_limit');
  });

  it('estimates prompt plus output reservation and stops before a request would exceed the rolling token budget', async () => {
    const request = { model: 'test-model', messages: [{ role: 'user', content: 'x'.repeat(120) }], max_tokens: 40 };
    const estimate = estimateProviderTokenReservation(request);
    expect(estimate.estimatedPromptTokens).toBeGreaterThan(0);
    expect(estimate.reservedTokens).toBe(estimate.estimatedPromptTokens + 40);

    const evidence = collector({ maxEstimatedTokensPerMinute: estimate.reservedTokens - 1 });
    const invoke = vi.fn(async () => ({ choices: [{ message: { content: 'must not run' } }] }));
    await expect(evidence.providerCall('budget', request, invoke)).rejects.toMatchObject({ reason: 'token_budget' });
    expect(invoke).not.toHaveBeenCalled();
    expect(evidence.providerRequests).toHaveLength(0);
    expect(evidence.gateStatus).toBe('token_budget');
    expect(evidence.tokenBudgetSnapshot).toMatchObject({ blockedAttempts: 1, stopDetails: { reason: 'estimated_request_would_exceed_rolling_token_budget' } });
  });

  it('accounts returned usage when it is available and blocks later calls if the conservative reservation is exceeded', async () => {
    const evidence = collector({ maxEstimatedTokensPerMinute: 1000 });
    await evidence.providerCall('usage', { model: 'test-model', messages: [{ role: 'user', content: 'hello' }], max_tokens: 10 }, async () => ({
      usage: { prompt_tokens: 35, completion_tokens: 22 },
      choices: [{ message: { content: 'ok' } }],
    }));
    expect(evidence.providerRequests[0].tokenUsage).toEqual({ input: 35, output: 22 });
    expect(evidence.providerRequests[0].tokenBudget.accountedTokens).toBeGreaterThanOrEqual(57);
    expect(evidence.tokenBudgetSnapshot.accountedTokensInWindow).toBeGreaterThanOrEqual(57);
  });

  it('closes the run after the last permitted response so later scenarios can be marked not_run', async () => {
    const evidence = collector({ maxProviderRequests: 1 });
    await evidence.providerCall('last-allowed', { model: 'test-model' }, async () => ({
      model: 'test-model', choices: [{ finish_reason: 'stop', message: { content: 'complete' } }],
    }));

    evidence.closeIfRequestBudgetExhausted();

    expect(evidence.gateStatus).toBe('request_limit');
    expect(classifyScenarioStatus({ assertionsPassed: false, expectedSecurityRejection: false, notRun: true })).toBe('not_run');
  });

  it('redacts personal fields and credentials from provider tool arguments and MCP results', async () => {
    const evidence = collector({ secrets: ['raw-test-secret'] });
    await evidence.providerCall('redaction', { model: 'test-model' }, async () => ({
      model: 'test-model', usage: { prompt_tokens: 5, completion_tokens: 2 },
      choices: [{ finish_reason: 'tool_calls', message: { tool_calls: [{
        function: { name: 'add_to_cart', arguments: JSON.stringify({ dish_id: 'D0001', address: '12 Private Road', api_key: 'raw-test-secret' }) },
      }] } }],
    }));
    await evidence.invokeMcp({
      scenarioId: 'redaction', toolName: 'view_cart', arguments: { email: 'user@example.com' },
      authenticatedUserRef: 'evaluation-user-alice',
    }, async () => ({ content: [{ type: 'text', text: JSON.stringify({ total: 100, delivery_address: '12 Private Road' }) }] }));

    const serialized = JSON.stringify({ provider: evidence.providerRequests, mcp: evidence.mcpInvocations });
    expect(serialized).toContain('D0001');
    expect(serialized).toContain('[REDACTED]');
    expect(serialized).not.toContain('raw-test-secret');
    expect(serialized).not.toContain('user@example.com');
    expect(serialized).not.toContain('12 Private Road');
    expect(evidence.providerRequests[0].tokenUsage).toEqual({ input: 5, output: 2 });
    expect(evidence.providerRequests[0].toolCalls[0].name).toBe('add_to_cart');
  });

  it('applies explicit statuses for blocked and unrun scenarios', () => {
    expect(classifyScenarioStatus({ assertionsPassed: false, expectedSecurityRejection: false, blockedByRateLimit: true })).toBe('blocked_by_rate_limit');
    expect(classifyScenarioStatus({ assertionsPassed: false, expectedSecurityRejection: false, notRun: true })).toBe('not_run');
  });
});
