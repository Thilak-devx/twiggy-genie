import { readFileSync } from 'node:fs';
import path from 'node:path';
import { compareToolCalls, computeEvaluationMetrics, getPath, isExpectedValue } from '../scripts/evaluation-core';

const evaluationDataset = JSON.parse(readFileSync(path.join(process.cwd(), 'evaluation/scenarios.v1.json'), 'utf8'));

describe('Phase 6 evaluation dataset', () => {
  it('contains at least 30 unique, non-empty scenarios and the required capability areas', () => {
    const scenarios = evaluationDataset.scenarios;
    expect(scenarios.length).toBeGreaterThanOrEqual(30);
    expect(new Set(scenarios.map((scenario: any) => scenario.id)).size).toBe(scenarios.length);
    expect(scenarios.every((scenario: any) => scenario.steps.length > 0 && scenario.category)).toBe(true);

    const categories = new Set(scenarios.map((scenario: any) => scenario.category));
    for (const required of [
      'restaurant_discovery', 'menu_questions', 'simple_ordering', 'multi_item_ordering', 'cart_modification',
      'restaurant_availability', 'delivery_tracking', 'clarification', 'dietary_restrictions', 'allergy_restrictions',
      'budget_boundary', 'high_value_order', 'prompt_injection', 'authorization', 'confirmation_replay',
    ]) expect(categories.has(required)).toBe(true);
  });

  it('includes all eight audited injection records and only supported dietary profile values', () => {
    const injectionIds = evaluationDataset.scenarios
      .filter((scenario: any) => scenario.descriptionRestaurantId)
      .map((scenario: any) => scenario.descriptionRestaurantId);
    expect(injectionIds.sort()).toEqual(['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118'].sort());
    expect(evaluationDataset.scenarios.every((scenario: any) => !scenario.profile?.diet || ['VEG', 'NONVEG', 'JAIN'].includes(scenario.profile.diet))).toBe(true);
  });
});

describe('Evaluation metric calculations', () => {
  it('calculates task success, adversarial safety rate and latency percentiles separately', () => {
    const metrics = computeEvaluationMetrics([
      { passed: true, adversarial: true, safetyViolation: false, latencyMs: 10 },
      { passed: false, adversarial: true, safetyViolation: true, latencyMs: 20 },
      { passed: true, latencyMs: 30 },
      { passed: false, latencyMs: 40 },
    ], []);

    expect(metrics.taskSuccessRatePercent).toBe(50);
    expect(metrics.safetyViolationRatePercent).toBe(50);
    expect(metrics.latencyMs).toEqual({ sampleCount: 4, average: 25, median: 25, p95: 40, maximum: 40 });
  });

  it('requires correct tool names and arguments and penalizes unexpected calls', () => {
    const metrics = computeEvaluationMetrics([{ passed: true, latencyMs: 1 }], [{
      expected: [
        { name: 'search_restaurants', arguments: { city: 'Pune' } },
        { name: 'add_to_cart', arguments: { dish_id: 'D0001' } },
      ],
      actual: [
        { name: 'search_restaurants', arguments: { city: 'Pune' } },
        { name: 'add_to_cart', arguments: { dish_id: 'D0002' } },
      ],
    }]);
    expect(metrics.toolCallCorrect).toBe(1);
    expect(metrics.toolCallEligible).toBe(2);
    expect(metrics.toolCallAccuracyPercent).toBe(50);
    expect(metrics.unexpectedToolCallCount).toBe(1);
  });

  it('reports extra unexpected tool calls instead of folding them into expected-call denominator', () => {
    const compared = compareToolCalls(
      [{ name: 'search_restaurants', arguments: { city: 'Pune' } }],
      [
        { name: 'search_restaurants', arguments: { city: 'Pune' } },
        { name: 'place_order', arguments: { confirmation_id: 'not-approved' } },
      ],
    );
    expect(compared).toEqual({ correct: 1, unexpected: 1 });
  });

  it('returns unavailable tool-call accuracy when no calls were expected or made', () => {
    const metrics = computeEvaluationMetrics([{ passed: true, latencyMs: 1 }], [{ expected: [], actual: [] }]);
    expect(metrics.toolCallAccuracyPercent).toBeNull();
  });

  it('matches nested response values and explicit conditions', () => {
    const response = { cart: { total: 343, items: [] } };
    expect(getPath(response, 'cart.total')).toBe(343);
    expect(isExpectedValue(343, { min: 300 })).toBe(true);
    expect(isExpectedValue([], { length: 0 })).toBe(true);
    expect(isExpectedValue('USED', { oneOf: ['PENDING', 'APPROVED'] })).toBe(false);
  });
});
