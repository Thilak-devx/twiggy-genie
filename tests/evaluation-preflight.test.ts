import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadEvaluationEnvironment, resolveLiveSafetyLimits, selectEvaluationScenarios } from '../scripts/evaluation-preflight';

describe('live evaluation pre-flight controls', () => {
  it('silently loads an existing environment file without replacing process values', () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'twiggy-eval-env-'));
    const envPath = path.join(directory, '.env');
    const variableName = 'TWIGGY_EVAL_DOTENV_TEST_VALUE';
    const previousValue = process.env[variableName];
    process.env[variableName] = 'already-present';
    writeFileSync(envPath, `${variableName}=from-file\n`, 'utf8');
    const log = vi.spyOn(console, 'log');
    const warn = vi.spyOn(console, 'warn');
    try {
      loadEvaluationEnvironment(envPath);
      expect(process.env[variableName]).toBe('already-present');
      expect(log).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    } finally {
      if (previousValue === undefined) delete process.env[variableName];
      else process.env[variableName] = previousValue;
      log.mockRestore();
      warn.mockRestore();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('selects individual scenarios without changing their expected outcomes', () => {
    const discovery = { id: 'discovery', expected: { calls: [{ name: 'search_restaurants' }] } };
    const allergy = { id: 'allergy', expected: { rejection: true } };
    const scenarios = [discovery, allergy, { id: 'other', expected: { status: 200 } }];

    const selected = selectEvaluationScenarios(scenarios, ['--mode=live', '--scenario=allergy,discovery', '--scenario', 'allergy']);

    expect(selected).toEqual([allergy, discovery]);
    expect(selected[0]).toBe(allergy);
    expect(selected[0].expected).toEqual({ rejection: true });
  });

  it('rejects unknown and missing scenario identifiers', () => {
    const scenarios = [{ id: 'known' }];
    expect(() => selectEvaluationScenarios(scenarios, ['--scenario=missing'])).toThrow('Unknown evaluation scenario ID');
    expect(() => selectEvaluationScenarios(scenarios, ['--scenario'])).toThrow('requires a scenario ID');
  });

  it('enforces a hard eight-request ceiling and 1500 ms minimum regardless of larger or unsafe environment values', () => {
    expect(resolveLiveSafetyLimits({ EVAL_LIVE_MAX_REQUESTS: '100', EVAL_LIVE_PACE_MS: '0' } as NodeJS.ProcessEnv))
      .toEqual({ maxProviderRequests: 8, minimumPacingMs: 1500, maxEstimatedTokensPerMinute: 6500 });
    expect(resolveLiveSafetyLimits({ EVAL_LIVE_MAX_REQUESTS: '3', EVAL_LIVE_PACE_MS: '2500' } as NodeJS.ProcessEnv))
      .toEqual({ maxProviderRequests: 3, minimumPacingMs: 2500, maxEstimatedTokensPerMinute: 6500 });
    expect(resolveLiveSafetyLimits({ EVAL_LIVE_TPM_BUDGET: '8000' } as NodeJS.ProcessEnv).maxEstimatedTokensPerMinute).toBe(7500);
    expect(resolveLiveSafetyLimits({ EVAL_LIVE_TPM_BUDGET: '2500' } as NodeJS.ProcessEnv).maxEstimatedTokensPerMinute).toBe(2500);
    expect(resolveLiveSafetyLimits({ EVAL_LIVE_TPM_BUDGET: '500' } as NodeJS.ProcessEnv).maxEstimatedTokensPerMinute).toBe(500);
    // CLI budget and pacing flags are deliberately not inputs to the resolver.
    expect(resolveLiveSafetyLimits({} as NodeJS.ProcessEnv)).toEqual({ maxProviderRequests: 8, minimumPacingMs: 1500, maxEstimatedTokensPerMinute: 6500 });
  });
});
