/** Filters, sorting and pages, with the same meaning as the API's (packages/application/src/filters.ts). */
import type { FieldInfo, FilterGroup, FilterRule, Paged } from '@pentacrm/contracts';
import { invalid } from '@pentacrm/domain/errors';

type Row = object;
const read = (row: Row, key: string) => (row as Record<string, unknown>)[key];
export const has = (text: string | null | undefined, part: string) =>
  !!text && text.toLowerCase().includes(part.toLowerCase());
export const digits = (text: string | null | undefined) => text?.replace(/\D/g, '') ?? '';

function rule(fields: FieldInfo[], { field: key, operator, value }: FilterRule, row: Row): boolean {
  const field = fields.find((f) => f.key === key);
  if (!field) throw invalid('That field cannot be filtered');
  const cannot = () => invalid(`"${field.label}" cannot be compared that way`);
  if (key === 'tagId') {
    const tags = read(row, 'tagIds') as string[];
    if (operator === 'is_empty' || operator === 'is_not_empty') return tags.length > 0 === (operator !== 'is_empty');
    if (operator === 'equals' || operator === 'not_equals')
      return tags.includes(String(value)) === (operator === 'equals');
    throw cannot();
  }
  const mine = read(row, key);
  const isEmpty = mine === null || mine === undefined || mine === '';
  if (operator === 'is_empty') return isEmpty;
  if (operator === 'is_not_empty') return !isEmpty;
  if (operator === 'contains') {
    if (field.type !== 'text') throw invalid(`"${field.label}" cannot be searched by text`);
    return has(String(mine ?? ''), String(value ?? ''));
  }
  const ordered = field.type === 'number' || field.type === 'date';
  const number = (v: unknown) => (field.type === 'date' ? Date.parse(String(v)) : Number(v));
  if (ordered && (value === '' || value === null || Number.isNaN(number(value))))
    throw invalid(`"${field.label}" needs a ${field.type}`);
  if (operator === 'greater_than' || operator === 'less_than') {
    if (!ordered) throw cannot();
    if (isEmpty) return false;
    return operator === 'greater_than' ? number(mine) > number(value) : number(mine) < number(value);
  }
  const same = isEmpty
    ? false
    : field.type === 'date'
      ? number(mine) >= number(value) && number(mine) < number(value) + 86_400_000
      : field.type === 'number'
        ? number(mine) === number(value)
        : String(mine).toLowerCase() === String(value ?? '').toLowerCase();
  return same === (operator === 'equals');
}

export function matches(fields: FieldInfo[], group: FilterGroup | undefined, row: Row): boolean {
  if (!group?.conditions.length) return true;
  const test = (node: FilterGroup['conditions'][number]) =>
    'conditions' in node ? matches(fields, node, row) : rule(fields, node, row);
  return group.match === 'any' ? group.conditions.some(test) : group.conditions.every(test);
}

/** "-createdAt" is newest first. Empty values come last either way. */
export function sorted<T extends Row>(rows: T[], sort: string): T[] {
  const key = sort.replace(/^-/, '');
  const way = sort.startsWith('-') ? -1 : 1;
  return [...rows].sort((a, b) => {
    const [x, y] = [read(a, key), read(b, key)];
    if (x === y) return 0;
    if (x === null || x === undefined) return 1;
    if (y === null || y === undefined) return -1;
    return way * (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y)));
  });
}

export const page = <T, R>(rows: T[], q: { page: number; pageSize: number }, out: (row: T) => R): Paged<R> => ({
  data: rows.slice((q.page - 1) * q.pageSize, q.page * q.pageSize).map(out),
  page: q.page,
  pageSize: q.pageSize,
  total: rows.length,
});
