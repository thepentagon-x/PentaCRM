'use client';
import type { FieldInfo, FilterGroup, FilterOperator, FilterRule } from '@pentacrm/contracts';
import { Button, Input, Popover, PopoverContent, PopoverTrigger, Select } from '@pentacrm/ui';
import { ListFilter, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { useLookups } from '@/hooks/use-api';

const OPERATORS: Record<FieldInfo['type'], FilterOperator[]> = {
  text: ['contains', 'equals', 'not_equals', 'is_empty', 'is_not_empty'],
  number: ['equals', 'greater_than', 'less_than', 'is_empty', 'is_not_empty'],
  date: ['greater_than', 'less_than', 'is_empty', 'is_not_empty'],
  select: ['equals', 'not_equals', 'is_empty', 'is_not_empty'],
};
const operatorsOf = (field: FieldInfo) => OPERATORS[field.choices ? 'select' : field.type];
const LABELS: Record<FilterOperator, string> = {
  equals: 'is',
  not_equals: 'is not',
  contains: 'contains',
  greater_than: 'is more than',
  less_than: 'is less than',
  is_empty: 'is empty',
  is_not_empty: 'is not empty',
};
const operatorLabel = (op: FilterOperator, type: FieldInfo['type']) =>
  type === 'date' && op === 'greater_than'
    ? 'is after'
    : type === 'date' && op === 'less_than'
      ? 'is before'
      : LABELS[op];

interface GroupProps {
  group: FilterGroup;
  fields: FieldInfo[];
  onChange: (group: FilterGroup) => void;
  nested?: boolean;
}

/** Edits conditions joined by "all" or "any", with one level of groups. Shared by filters and automations. */
export function ConditionEditor({ group, fields, onChange, nested }: GroupProps) {
  const lookups = useLookups();
  const first = fields[0];
  if (!first) return null;
  const fresh = (field: FieldInfo): FilterRule => ({
    field: field.key,
    operator: operatorsOf(field)[0] as FilterOperator,
    value: '',
  });
  const replace = (index: number, node: FilterGroup['conditions'][number]) =>
    onChange({ ...group, conditions: group.conditions.map((c, i) => (i === index ? node : c)) });
  const remove = (index: number) => onChange({ ...group, conditions: group.conditions.filter((_, i) => i !== index) });

  return (
    <div className={nested ? 'grid gap-2 rounded-md border bg-shell p-2' : 'grid gap-2'}>
      {group.conditions.length > 1 && (
        <label className="flex items-center gap-2 text-muted">
          Match
          <Select
            className="w-auto"
            value={group.match}
            onChange={(e) => onChange({ ...group, match: e.target.value as 'all' | 'any' })}
          >
            <option value="all">all of these</option>
            <option value="any">any of these</option>
          </Select>
        </label>
      )}
      {group.conditions.map((node, i) => {
        if ('conditions' in node) {
          return (
            <div key={i} className="flex items-start gap-1">
              <div className="flex-1">
                <ConditionEditor
                  nested
                  group={node}
                  fields={fields}
                  onChange={(g) => (g.conditions.length ? replace(i, g as typeof node) : remove(i))}
                />
              </div>
              <Button variant="ghost" size="icon" aria-label="Remove group" onClick={() => remove(i)}>
                <X />
              </Button>
            </div>
          );
        }
        const field = fields.find((f) => f.key === node.field) ?? first;
        const needsValue = node.operator !== 'is_empty' && node.operator !== 'is_not_empty';
        const value = String(node.value ?? '');
        const setValue = (v: string) => replace(i, { ...node, value: v });
        return (
          <div key={i} className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap">
            <Select
              aria-label="Field"
              className="sm:w-36"
              value={field.key}
              onChange={(e) => replace(i, fresh(fields.find((f) => f.key === e.target.value) ?? first))}
            >
              {fields.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Condition"
              className="sm:w-32"
              value={node.operator}
              onChange={(e) => replace(i, { ...node, operator: e.target.value as FilterOperator })}
            >
              {operatorsOf(field).map((op) => (
                <option key={op} value={op}>
                  {operatorLabel(op, field.type)}
                </option>
              ))}
            </Select>
            {needsValue &&
              (field.options || field.choices ? (
                <Select aria-label="Value" className="sm:w-40" value={value} onChange={(e) => setValue(e.target.value)}>
                  <option value="">Choose…</option>
                  {(field.options ? lookups[field.options] : []).map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                  {Object.entries(field.choices ?? {}).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input
                  aria-label="Value"
                  className="sm:w-40"
                  type={field.type === 'text' ? 'text' : field.type}
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                />
              ))}
            <Button variant="ghost" size="icon" aria-label="Remove condition" onClick={() => remove(i)}>
              <X />
            </Button>
          </div>
        );
      })}
      <div className="flex gap-1">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onChange({ ...group, conditions: [...group.conditions, fresh(first)] })}
        >
          <Plus /> Add condition
        </Button>
        {!nested && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              onChange({ ...group, conditions: [...group.conditions, { match: 'any', conditions: [fresh(first)] }] })
            }
          >
            <Plus /> Add group
          </Button>
        )}
      </div>
    </div>
  );
}

const isReady = (rule: FilterRule) =>
  rule.operator === 'is_empty' || rule.operator === 'is_not_empty' || String(rule.value ?? '') !== '';
/** Drops half-finished conditions so they do not hide every row. */
export const completeFilter = (group: FilterGroup): FilterGroup => ({
  ...group,
  conditions: group.conditions
    .map((n) => ('conditions' in n ? { ...n, conditions: n.conditions.filter(isReady) } : n))
    .filter((n) => ('conditions' in n ? n.conditions.length > 0 : isReady(n))),
});

export function FilterButton({
  value,
  fields,
  onChange,
}: {
  value: FilterGroup;
  fields: FieldInfo[];
  onChange: (group: FilterGroup) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const count = value.conditions.length;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next)
          setDraft(
            value.conditions.length
              ? value
              : { match: 'all', conditions: [{ field: fields[0]?.key ?? '', operator: 'contains', value: '' }] },
          );
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          tip="Show only records that match your conditions"
          className={count ? 'border-select text-select' : undefined}
        >
          <ListFilter /> Filter{count > 0 && ` (${count})`}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="sm:w-[31rem]">
        <ConditionEditor group={draft} fields={fields} onChange={setDraft} />
        <div className="mt-3 flex justify-end gap-2 border-t pt-3">
          <Button
            onClick={() => {
              onChange({ match: 'all', conditions: [] });
              setOpen(false);
            }}
          >
            Clear
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              onChange(completeFilter(draft));
              setOpen(false);
            }}
          >
            Apply filter
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
