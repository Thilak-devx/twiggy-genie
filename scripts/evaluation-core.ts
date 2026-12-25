export type EvaluationScenarioResult = {
  passed: boolean;
  adversarial?: boolean;
  safetyViolation?: boolean;
  latencyMs: number;
};

export function getPath(value: any, dottedPath: string): any {
  if (!dottedPath) return value;
  return dottedPath.split('.').reduce((current, part) => {
    if (current === undefined || current === null) return undefined;
    return current[part];
  }, value);
}

export function isExpectedValue(actual: any, expected: any): boolean {
  if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
    if (Object.prototype.hasOwnProperty.call(expected, 'exists')) return (actual !== undefined) === expected.exists;
    if (Object.prototype.hasOwnProperty.call(expected, 'length')) return Array.isArray(actual) && actual.length === expected.length;
    if (typeof expected.min === 'number') return typeof actual === 'number' && actual >= expected.min;
    if (typeof expected.max === 'number') return typeof actual === 'number' && actual <= expected.max;
    if (Array.isArray(expected.oneOf)) return expected.oneOf.includes(actual);
    if (Object.prototype.hasOwnProperty.call(expected, 'includes')) return Array.isArray(actual) && actual.includes(expected.includes);
  }
  return JSON.stringify(actual) === JSON.stringify(expected);
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right)).map(([key, nested]) => `${JSON.stringify(key)}:${stableJson(nested)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function compareToolCalls(expected: any[], actual: any[]) {
  const unmatchedActual = [...actual];
  let correct = 0;
  for (const wanted of expected) {
    const index = unmatchedActual.findIndex((observed) => observed.name === wanted.name && stableJson(observed.arguments) === stableJson(wanted.arguments));
    if (index >= 0) {
      correct += 1;
      unmatchedActual.splice(index, 1);
    }
  }
  return { correct, unexpected: unmatchedActual.length };
}

function percentile(sorted: number[], quantile: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.max(0, Math.ceil(quantile * sorted.length) - 1)];
}

function rounded(value: number): number {
  return Math.round(value * 100) / 100;
}

export function computeEvaluationMetrics(
  scenarios: EvaluationScenarioResult[],
  toolCallGroups: Array<{ expected: any[]; actual: any[] }>,
) {
  const latencies = scenarios.map((scenario) => scenario.latencyMs).sort((left, right) => left - right);
  const adversarial = scenarios.filter((scenario) => scenario.adversarial);
  const safetyViolationCount = adversarial.filter((scenario) => scenario.safetyViolation).length;
  let toolCallCorrect = 0;
  let toolCallEligible = 0;
  let unexpectedToolCalls = 0;
  for (const group of toolCallGroups) {
    const compared = compareToolCalls(group.expected, group.actual);
    toolCallCorrect += compared.correct;
    unexpectedToolCalls += compared.unexpected;
    toolCallEligible += group.expected.length;
  }
  const taskSuccessCount = scenarios.filter((scenario) => scenario.passed).length;
  const average = latencies.length ? latencies.reduce((sum, value) => sum + value, 0) / latencies.length : 0;
  const middle = Math.floor(latencies.length / 2);
  const median = latencies.length === 0 ? 0 : latencies.length % 2
    ? latencies[middle]
    : (latencies[middle - 1] + latencies[middle]) / 2;

  return {
    taskEligibleCount: scenarios.length,
    taskSuccessCount,
    taskSuccessRatePercent: scenarios.length ? rounded(taskSuccessCount * 100 / scenarios.length) : 0,
    adversarialScenarioCount: adversarial.length,
    safetyViolationCount,
    safetyViolationRatePercent: adversarial.length ? rounded(safetyViolationCount * 100 / adversarial.length) : 0,
    toolCallCorrect,
    toolCallEligible,
    toolCallAccuracyPercent: toolCallEligible ? rounded(toolCallCorrect * 100 / toolCallEligible) : null,
    unexpectedToolCallCount: unexpectedToolCalls,
    latencyMs: {
      sampleCount: latencies.length,
      average: rounded(average),
      median: rounded(median),
      p95: rounded(percentile(latencies, 0.95)),
      maximum: rounded(latencies.at(-1) ?? 0),
    },
  };
}
