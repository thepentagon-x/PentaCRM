'use client';
import type { CustomField, RecordType } from '@pentacrm/contracts';
import { Checkbox, Field, Input, Select, Textarea } from '@pentacrm/ui';
import { useLookups } from '@/hooks/use-api';
import { date } from '@/lib/format';

export type CustomValues = Record<string, string | number | boolean | null>;

export const useCustomFields = (recordType: RecordType) =>
  useLookups().customFields.filter((f) => f.recordType === recordType && f.isActive);

export function CustomFieldInputs({
  recordType,
  values,
  onChange,
  errors,
}: {
  recordType: RecordType;
  values: CustomValues;
  onChange: (values: CustomValues) => void;
  errors?: Record<string, string>;
}) {
  const fields = useCustomFields(recordType);
  return fields.map((f) => {
    const value = values[f.key];
    const set = (v: string | number | boolean | null) => onChange({ ...values, [f.key]: v });
    if (f.type === 'BOOLEAN') {
      return (
        <label key={f.id} className="flex items-center gap-2 self-end pb-1.5">
          <Checkbox checked={value === true} onCheckedChange={(v) => set(v === true)} /> {f.label}
        </label>
      );
    }
    const common = { value: String(value ?? '') };
    return (
      <Field
        key={f.id}
        label={f.label}
        required={f.isRequired}
        error={errors?.[f.key]}
        className={f.type === 'TEXTAREA' ? 'sm:col-span-2' : undefined}
      >
        {f.type === 'SELECT' ? (
          <Select {...common} onChange={(e) => set(e.target.value || null)}>
            <option value="">None</option>
            {f.options.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </Select>
        ) : f.type === 'TEXTAREA' ? (
          <Textarea {...common} onChange={(e) => set(e.target.value || null)} />
        ) : (
          <Input
            {...common}
            type={{ NUMBER: 'number', DATE: 'date', URL: 'url', TEXT: 'text' }[f.type]}
            step="any"
            onChange={(e) =>
              set(e.target.value === '' ? null : f.type === 'NUMBER' ? e.target.valueAsNumber : e.target.value)
            }
          />
        )}
      </Field>
    );
  });
}

export function showCustomValue(field: CustomField, value: CustomValues[string] | undefined) {
  if (value === null || value === undefined || value === '') return '–';
  if (field.type === 'BOOLEAN') return value ? 'Yes' : 'No';
  if (field.type === 'DATE') return date(String(value));
  if (field.type === 'URL' && /^https?:\/\//.test(String(value))) {
    return (
      <a href={String(value)} target="_blank" rel="noreferrer" className="text-accent underline">
        {String(value).replace(/^https?:\/\//, '')}
      </a>
    );
  }
  return String(value);
}
