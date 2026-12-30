import { expect, test } from 'vitest';
import { aiCost, aiLimitState } from './ai-cost';

const none = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

test('the cost follows the price list, and a long prompt costs five times as much', () => {
  expect(aiCost({ ...none, input: 100_000 })).toBeCloseTo(0.01);
  expect(aiCost({ ...none, output: 1_000_000 })).toBeCloseTo(0.5);
  expect(aiCost({ ...none, cacheRead: 50_000, cacheWrite: 50_000 })).toBeCloseTo(0.00675);
  // What was cached counts toward the length as well.
  expect(aiCost({ ...none, input: 1, cacheRead: 100_000, output: 1000 })).toBeCloseTo(0.0075, 5);
});

test('the limit warns at 80% and stops at 100%', () => {
  expect([15.99, 16, 19.99, 20, 25].map((spent) => aiLimitState(spent, 20))).toEqual([
    'OK',
    'NEAR',
    'NEAR',
    'REACHED',
    'REACHED',
  ]);
  expect(aiLimitState(0, 0)).toBe('REACHED');
});
