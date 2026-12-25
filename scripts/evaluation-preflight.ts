import dotenv from 'dotenv';
import path from 'node:path';

export type LiveSafetyLimits = {
  maxProviderRequests: number;
  minimumPacingMs: number;
  maxEstimatedTokensPerMinute: number;
};

export function loadEvaluationEnvironment(envPath = path.resolve(process.cwd(), '.env')): void {
  // dotenv is intentionally quiet by default. Never return or print parsed values.
  const result = dotenv.config({ path: envPath, override: false });
  const error = result.error as (NodeJS.ErrnoException | undefined);
  if (error && error.code !== 'ENOENT') {
    throw new Error('Unable to load the evaluation environment file. Check its path and permissions.');
  }
}

function integerValue(value: string | undefined): number | undefined {
  if (value === undefined || !/^\d+$/.test(value.trim())) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

export function resolveLiveSafetyLimits(env: NodeJS.ProcessEnv = process.env): LiveSafetyLimits {
  const requestedMaximum = integerValue(env.EVAL_LIVE_MAX_REQUESTS);
  const requestedPacing = integerValue(env.EVAL_LIVE_PACE_MS);
  const requestedTokenBudget = integerValue(env.EVAL_LIVE_TPM_BUDGET);
  return {
    maxProviderRequests: requestedMaximum && requestedMaximum > 0 ? Math.min(8, requestedMaximum) : 8,
    minimumPacingMs: requestedPacing !== undefined ? Math.max(1500, Math.min(60_000, requestedPacing)) : 1500,
    // Stay below Groq's observed 8,000 TPM limit with a buffer for estimator
    // variance and usage from the provider's rolling window outside this run.
    maxEstimatedTokensPerMinute: requestedTokenBudget && requestedTokenBudget > 0
      ? Math.min(7500, requestedTokenBudget)
      : 6500,
  };
}

export function selectEvaluationScenarios<T extends { id: string }>(
  scenarios: T[],
  args: string[],
): T[] {
  const requestedIds: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg.startsWith('--scenario=')) {
      requestedIds.push(...arg.slice('--scenario='.length).split(',').map((id) => id.trim()).filter(Boolean));
    } else if (arg === '--scenario') {
      const next = args[index + 1];
      if (!next || next.startsWith('--')) throw new Error('--scenario requires a scenario ID.');
      requestedIds.push(...next.split(',').map((id) => id.trim()).filter(Boolean));
      index += 1;
    }
  }

  if (requestedIds.length === 0) return scenarios;
  const distinctIds = [...new Set(requestedIds)];
  const byId = new Map(scenarios.map((scenario) => [scenario.id, scenario]));
  const unknownIds = distinctIds.filter((id) => !byId.has(id));
  if (unknownIds.length > 0) throw new Error(`Unknown evaluation scenario ID(s): ${unknownIds.join(', ')}`);
  return distinctIds.map((id) => byId.get(id)!);
}
