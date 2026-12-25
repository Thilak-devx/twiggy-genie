import { describe, it, expect, vi } from 'vitest';
import {
  DiagnosticEvidenceCollector,
  estimateProviderTokenReservation,
  DiagnosticGateError,
} from '../scripts/diagnostic-evidence';

const fastWait = async (_ms: number): Promise<void> => {
  return;
};

function makeCollector(overrides: Parameters<typeof DiagnosticEvidenceCollector>[0] = {}) {
  return new DiagnosticEvidenceCollector({
    maxProviderRequests: 8,
    pacingMs: 0,
    maxEstimatedTokensPerMinute: 6500,
    wait: fastWait,
    ...overrides,
  });
}

function mockCompletion(inputTokens = 10, outputTokens = 10, model = 'test-model') {
  return {
    model,
    choices: [{ finish_reason: 'stop', message: { content: 'ok', tool_calls: [] } }],
    usage: { prompt_tokens: inputTokens, completion_tokens: outputTokens },
  } as any;
}

function incompleteUsage(outputMissing: boolean) {
  return {
    model: 'test-model',
    choices: [{ finish_reason: 'stop', message: { content: 'ok', tool_calls: [] } }],
    usage: outputMissing
      ? { prompt_tokens: 5, completion_tokens: null }
      : { prompt_tokens: null, completion_tokens: 5 },
  } as any;
}

function invalidUsage() {
  return {
    model: 'test-model',
    choices: [{ finish_reason: 'stop', message: { content: 'ok', tool_calls: [] } }],
    usage: { prompt_tokens: 'five', completion_tokens: 'ten' },
  } as any;
}

describe('DiagnosticEvidenceCollector token accounting', () => {
  describe('estimateProviderTokenReservation', () => {
    it('reserves prompt estimate plus maximum output tokens', () => {
      const request = { messages: [{ role: 'user', content: 'hello world' }], max_tokens: 500 };
      const result = estimateProviderTokenReservation(request);
      expect(result.estimatedPromptTokens).toBeGreaterThan(0);
      expect(result.reservedTokens).toBe(result.estimatedPromptTokens + 500);
    });

    it('uses max_completion_tokens when max_tokens is absent', () => {
      const request = { messages: [{ role: 'user', content: 'hi' }], max_completion_tokens: 250 };
      const result = estimateProviderTokenReservation(request);
      expect(result.reservedTokens).toBe(result.estimatedPromptTokens + 250);
    });

    it('reserves zero output tokens when neither max_tokens nor max_completion_tokens is set', () => {
      const request = { messages: [{ role: 'user', content: 'hi' }] };
      const result = estimateProviderTokenReservation(request);
      expect(result.reservedTokens).toBe(result.estimatedPromptTokens);
    });
  });

  describe('downward reconciliation (release unused reservation)', () => {
    it('releases unused reservation when actual usage is below the reservation', async () => {
      const request = { messages: [{ role: 'user', content: 'hello world' }], max_tokens: 500 };
      const reservation = estimateProviderTokenReservation(request).reservedTokens;
      const collector = makeCollector({ maxEstimatedTokensPerMinute: 6500 });
      const invoke = vi.fn().mockResolvedValue(mockCompletion(10, 10)); // actual 20 << reservation

      await collector.providerCall('s1', request, invoke);

      const snap = collector.tokenBudgetSnapshot;
      expect(snap.accountedTokensInWindow).toBe(20);
      expect(snap.accountedTokensInWindow).toBeLessThan(reservation);
      expect(snap.accountedTokensTotal).toBe(20);
    });

    it('never allows negative accounting after releasing unused reservation', async () => {
      const request = { messages: [{ role: 'user', content: 'x'.repeat(1000) }], max_tokens: 1000 };
      const reservation = estimateProviderTokenReservation(request).reservedTokens;
      const collector = makeCollector({ maxEstimatedTokensPerMinute: 6500 });
      const invoke = vi.fn().mockResolvedValue(mockCompletion(0, 0)); // actual 0

      await collector.providerCall('s1', request, invoke);

      const snap = collector.tokenBudgetSnapshot;
      expect(snap.accountedTokensInWindow).toBe(0);
      expect(snap.accountedTokensTotal).toBeGreaterThanOrEqual(0);
      expect(snap.accountedTokensTotal).toBeLessThan(reservation);
    });
  });

  describe('upward reconciliation', () => {
    it('increases accounting when actual usage exceeds the reservation', async () => {
      const request = { messages: [{ role: 'user', content: 'hi' }], max_tokens: 50 };
      const reservation = estimateProviderTokenReservation(request).reservedTokens;
      const collector = makeCollector({ maxEstimatedTokensPerMinute: 6500 });
      const invoke = vi.fn().mockResolvedValue(mockCompletion(500, 500)); // actual 1000 > reservation

      await collector.providerCall('s1', request, invoke);

      const snap = collector.tokenBudgetSnapshot;
      expect(snap.accountedTokensInWindow).toBe(1000);
      expect(snap.accountedTokensInWindow).toBeGreaterThan(reservation);
    });
  });

  describe('missing or invalid usage retains the conservative reservation', () => {
    it('retains reservation when output usage is missing (null)', async () => {
      const request = { messages: [{ role: 'user', content: 'hi' }], max_tokens: 500 };
      const reservation = estimateProviderTokenReservation(request).reservedTokens;
      const collector = makeCollector({ maxEstimatedTokensPerMinute: 6500 });
      const invoke = vi.fn().mockResolvedValue(incompleteUsage(true));

      await collector.providerCall('s1', request, invoke);

      expect(collector.tokenBudgetSnapshot.accountedTokensInWindow).toBe(reservation);
      expect(collector.tokenBudgetSnapshot.accountedTokensTotal).toBe(reservation);
    });

    it('retains reservation when input usage is missing (null)', async () => {
      const request = { messages: [{ role: 'user', content: 'hi' }], max_tokens: 500 };
      const reservation = estimateProviderTokenReservation(request).reservedTokens;
      const collector = makeCollector({ maxEstimatedTokensPerMinute: 6500 });
      const invoke = vi.fn().mockResolvedValue(incompleteUsage(false));

      await collector.providerCall('s1', request, invoke);

      expect(collector.tokenBudgetSnapshot.accountedTokensInWindow).toBe(reservation);
    });

    it('retains reservation when usage is invalid (non-numeric strings)', async () => {
      const request = { messages: [{ role: 'user', content: 'hi' }], max_tokens: 500 };
      const reservation = estimateProviderTokenReservation(request).reservedTokens;
      const collector = makeCollector({ maxEstimatedTokensPerMinute: 6500 });
      const invoke = vi.fn().mockResolvedValue(invalidUsage());

      await collector.providerCall('s1', request, invoke);

      expect(collector.tokenBudgetSnapshot.accountedTokensInWindow).toBe(reservation);
    });
  });

  describe('duplicate reconciliation prevention', () => {
    it('reconciles exactly once and does not double-count the same entry', async () => {
      const request = { messages: [{ role: 'user', content: 'hello world' }], max_tokens: 500 };
      const reservation = estimateProviderTokenReservation(request).reservedTokens;
      const collector = makeCollector({ maxEstimatedTokensPerMinute: 6500 });
      const invoke = vi.fn().mockResolvedValue(mockCompletion(10, 10)); // actual 20

      await collector.providerCall('s1', request, invoke);

      const snap = collector.tokenBudgetSnapshot;
      expect(snap.accountedTokensInWindow).toBe(20); // reconciled once to actual
      expect(snap.accountedTokensTotal).toBe(20);
      expect(snap.accountedTokensTotal).toBeLessThan(reservation);

      // A second independent request adds its own actual usage; the first entry is not re-charged.
      await collector.providerCall('s2', request, invoke);
      const snap2 = collector.tokenBudgetSnapshot;
      expect(snap2.accountedTokensTotal).toBe(40); // 20 + 20, not 60
    });
  });

  describe('rolling token window', () => {
    it('prunes window entries older than 60 seconds', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
      try {
        const collector = makeCollector({ maxEstimatedTokensPerMinute: 6500, pacingMs: 0 });
        const request = { messages: [{ role: 'user', content: 'hi' }], max_tokens: 50 };
        const invoke = vi.fn().mockResolvedValue(mockCompletion(10, 10));
        const single = estimateProviderTokenReservation(request).reservedTokens;

        await collector.providerCall('s1', request, invoke);
        // With correct reconciliation the window holds actual usage (20), not the reservation.
        expect(collector.tokenBudgetSnapshot.accountedTokensInWindow).toBe(20);
        expect(single).toBeGreaterThan(20);

        vi.setSystemTime(new Date('2026-01-01T00:01:01Z'));
        await collector.providerCall('s2', request, invoke);

        // The first entry aged out of the 60s rolling window; only the second entry remains.
        expect(collector.tokenBudgetSnapshot.accountedTokensInWindow).toBe(20);
        expect(collector.providerRequests).toHaveLength(2);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('providerCall budget gating', () => {
    it('blocks with token_budget when the reservation alone exceeds the rolling budget, without invoking the provider', async () => {
      const collector = makeCollector({ maxEstimatedTokensPerMinute: 100 });
      const invoke = vi.fn().mockResolvedValue(mockCompletion(10, 10));
      const request = { messages: [{ role: 'user', content: 'x'.repeat(400) }] };

      await expect(collector.providerCall('s1', request, invoke)).rejects.toBeInstanceOf(DiagnosticGateError);

      expect(invoke).not.toHaveBeenCalled();
      expect(collector.gateStatus).toBe('token_budget');
      expect(collector.providerRequests).toHaveLength(0);
      expect(collector.tokenBudgetSnapshot.blockedAttempts).toBe(1);
    });

    it('enforces maxProviderRequests and then returns request_limit', async () => {
      const collector = makeCollector({ maxProviderRequests: 1 });
      const invoke = vi.fn().mockResolvedValue(mockCompletion(10, 10));
      const request = { messages: [{ role: 'user', content: 'hi' }] };

      await collector.providerCall('s1', request, invoke);
      expect(collector.providerRequests).toHaveLength(1);

      await expect(collector.providerCall('s2', request, invoke)).rejects.toBeInstanceOf(DiagnosticGateError);
      expect(collector.gateStatus).toBe('request_limit');
      expect(invoke).toHaveBeenCalledTimes(1);
    });

    it('records HTTP 429 as rate_limited and does not retry', async () => {
      const collector = makeCollector();
      const error: any = new Error('rate limited');
      error.status = 429;
      error.error = { code: 'rate_limit_exceeded', message: 'Too many requests' };
      const invoke = vi.fn().mockRejectedValue(error);
      const request = { messages: [{ role: 'user', content: 'hi' }] };

      await expect(collector.providerCall('s1', request, invoke)).rejects.toThrow();
      expect(invoke).toHaveBeenCalledTimes(1);
      expect(collector.gateStatus).toBe('rate_limit');
      expect(collector.providerRequests[0].httpStatus).toBe(429);
      expect(collector.providerRequests[0].completionStatus).toBe('rate_limited');
    });
  });

  describe('R007-style scenario fits within the existing 6,500 budget after correct reconciliation', () => {
    it('allows a later scenario when an earlier large reservation is reconciled downward to actual usage', async () => {
      const collector = makeCollector({ maxEstimatedTokensPerMinute: 6500, pacingMs: 0 });
      const invoke = vi.fn().mockResolvedValue(mockCompletion(100, 100)); // actual 200

      // Earlier scenario (like the one that returned HTTP 200): large reservation, small actual usage.
      const earlierRequest = { messages: [{ role: 'user', content: 'x'.repeat(6000) }], max_tokens: 1000 };
      const earlierReservation = estimateProviderTokenReservation(earlierRequest).reservedTokens;
      await collector.providerCall('earlier', earlierRequest, invoke);
      expect(collector.gateStatus).toBe('open');

      // Downward reconciliation released the unused reservation to actual usage (200).
      const afterFirst = collector.tokenBudgetSnapshot;
      expect(afterFirst.accountedTokensInWindow).toBe(200);
      expect(afterFirst.accountedTokensInWindow).toBeLessThan(earlierReservation);

      // R007-style next request: estimate ~3.3k. Added to the unreleased reservation it would exceed budget;
      // added to the reconciled actual usage it fits within 6,500.
      const nextRequest = { messages: [{ role: 'user', content: 'y'.repeat(4000) }], max_tokens: 1000 };
      const nextReservation = estimateProviderTokenReservation(nextRequest).reservedTokens;
      expect(earlierReservation + nextReservation).toBeGreaterThan(6500); // old buggy math blocks
      expect(afterFirst.accountedTokensInWindow + nextReservation).toBeLessThanOrEqual(6500); // fix allows

      await collector.providerCall('r007', nextRequest, invoke);
      expect(collector.gateStatus).toBe('open');
      expect(invoke).toHaveBeenCalledTimes(2);
    });
  });
});
