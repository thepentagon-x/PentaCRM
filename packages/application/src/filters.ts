import {
  CONTACT_FIELDS,
  DEAL_FIELDS,
  LEAD_FIELDS,
  ORGANIZATION_FIELDS,
  type FieldInfo,
  type FilterGroup,
  type FilterRule,
} from '@pentacrm/contracts';
import { invalid } from '@pentacrm/domain';

type Where = Record<string, unknown>;
const NEVER = { id: { in: [] as string[] } };
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Columns that cannot be null, where "is empty" would be a type error. */
const REQUIRED = new Set(['fullName', 'name', 'stageId', 'enquiredAt', 'createdAt', 'updatedAt', 'probability']);

function scalar(field: FieldInfo, value: FilterRule['value']) {
  if (field.type === 'number') {
    const n = Number(value);
    if (value === null || value === '' || !Number.isFinite(n)) throw invalid(`"${field.label}" needs a number`);
    return n;
  }
  if (field.type === 'date') {
    const d = new Date(String(value ?? ''));
    if (Number.isNaN(d.getTime())) throw invalid(`"${field.label}" needs a date`);
    return d;
  }
  if (field.type === 'select' && !UUID.test(String(value))) throw invalid(`Choose a value for "${field.label}"`);
  return String(value ?? '');
}

function ruleWhere(fields: FieldInfo[], rule: FilterRule): Where {
  // The field must be on the list, so a request can never name an arbitrary column or relation.
  const field = fields.find((f) => f.key === rule.field);
  if (!field) throw invalid('That field cannot be filtered');
  const { key, type } = field;
  if (key === 'tagId') {
    const some = { tags: { some: {} } };
    if (rule.operator === 'is_empty') return { NOT: some };
    if (rule.operator === 'is_not_empty') return some;
    const has = { tags: { some: { tagId: scalar(field, rule.value) } } };
    if (rule.operator === 'equals') return has;
    if (rule.operator === 'not_equals') return { NOT: has };
    throw invalid(`"${field.label}" cannot be compared that way`);
  }
  const empty: Where = REQUIRED.has(key)
    ? NEVER
    : type === 'text'
      ? { OR: [{ [key]: null }, { [key]: '' }] }
      : { [key]: null };
  switch (rule.operator) {
    case 'is_empty':
      return empty;
    case 'is_not_empty':
      return { NOT: empty };
    case 'equals':
    case 'not_equals': {
      const value = scalar(field, rule.value);
      const same: Where =
        type === 'text'
          ? { [key]: { equals: value, mode: 'insensitive' } }
          : type === 'date'
            ? { [key]: { gte: value, lt: new Date((value as Date).getTime() + 86_400_000) } }
            : { [key]: value };
      // SQL leaves out empty values from "is not"; people expect to see them.
      return rule.operator === 'equals' ? same : { OR: [{ NOT: same }, empty] };
    }
    case 'contains':
      if (type !== 'text') throw invalid(`"${field.label}" cannot be searched by text`);
      return { [key]: like(String(rule.value ?? '')) };
    case 'greater_than':
    case 'less_than':
      if (type !== 'number' && type !== 'date') throw invalid(`"${field.label}" cannot be compared that way`);
      return { [key]: { [rule.operator === 'greater_than' ? 'gt' : 'lt']: scalar(field, rule.value) } };
  }
}

function groupWhere(fields: FieldInfo[], group: FilterGroup | undefined): Where {
  if (!group?.conditions.length) return {};
  const parts = group.conditions.map((node) =>
    'conditions' in node ? groupWhere(fields, node) : ruleWhere(fields, node),
  );
  return group.match === 'any' ? { OR: parts } : { AND: parts };
}

export const leadFilter = (g?: FilterGroup) => groupWhere(LEAD_FIELDS, g);
export const dealFilter = (g?: FilterGroup) => groupWhere(DEAL_FIELDS, g);
export const contactFilter = (g?: FilterGroup) => groupWhere(CONTACT_FIELDS, g);
export const organizationFilter = (g?: FilterGroup) => groupWhere(ORGANIZATION_FIELDS, g);

const NULLABLE = new Set(['company', 'dealValue', 'value', 'followUpAt', 'expectedCloseDate']);
/** "-createdAt" → newest first. The ID breaks ties, so paging never repeats or skips a row. */
export function orderBy(sort: string): Record<string, unknown>[] {
  const direction = sort.startsWith('-') ? 'desc' : 'asc';
  const key = sort.replace(/^-/, '');
  return [{ [key]: NULLABLE.has(key) ? { sort: direction, nulls: 'last' } : direction }, { id: direction }];
}

/** Text search. PostgreSQL would read %, _ and backslash as wildcards, so they are escaped. */
export const like = (text: string) => ({
  contains: text.replace(/[\\%_]/g, (ch) => `\\${ch}`),
  mode: 'insensitive' as const,
});
