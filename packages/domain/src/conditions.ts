export const CONDITION_OPERATORS = [
  'equals',
  'not_equals',
  'contains',
  'greater_than',
  'less_than',
  'is_empty',
  'is_not_empty',
] as const;
export type ConditionOperator = (typeof CONDITION_OPERATORS)[number];

export interface Condition {
  field: string;
  operator: ConditionOperator;
  value?: string | number | boolean | null;
}
export interface ConditionGroup {
  match: 'all' | 'any';
  conditions: (Condition | ConditionGroup)[];
}

const isGroup = (node: Condition | ConditionGroup): node is ConditionGroup => 'conditions' in node;
const isBlank = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

/** Numbers and dates share one scale, so "less than" works for both. */
function toNumber(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isNaN(n) ? Date.parse(value) : n;
  }
  return Number.NaN;
}

const text = (v: unknown) =>
  String(v ?? '')
    .trim()
    .toLowerCase();

function sameValue(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(actual)) return actual.some((item) => text(item) === text(expected));
  if (typeof actual === 'number' || actual instanceof Date) return toNumber(actual) === toNumber(expected);
  return text(actual) === text(expected);
}

function test(condition: Condition, record: Record<string, unknown>): boolean {
  // Own properties only, so a field name can never reach the prototype chain.
  const actual = Object.hasOwn(record, condition.field) ? record[condition.field] : undefined;
  switch (condition.operator) {
    case 'is_empty':
      return isBlank(actual);
    case 'is_not_empty':
      return !isBlank(actual);
    case 'equals':
      return sameValue(actual, condition.value);
    case 'not_equals':
      return !sameValue(actual, condition.value);
    case 'contains':
      return Array.isArray(actual)
        ? actual.some((item) => text(item).includes(text(condition.value)))
        : text(actual).includes(text(condition.value));
    // Comparisons with NaN are false, so a blank or unparseable value never matches.
    case 'greater_than':
      return toNumber(actual) > toNumber(condition.value);
    case 'less_than':
      return toNumber(actual) < toNumber(condition.value);
  }
}

/** An empty group matches everything. */
export function matches(group: ConditionGroup, record: Record<string, unknown>): boolean {
  if (group.conditions.length === 0) return true;
  const check = (node: Condition | ConditionGroup) => (isGroup(node) ? matches(node, record) : test(node, record));
  return group.match === 'any' ? group.conditions.some(check) : group.conditions.every(check);
}
