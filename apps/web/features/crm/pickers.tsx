'use client';
import type { ContactListItem, Paged, Ref } from '@pentacrm/contracts';
import { Field, Input, Select } from '@pentacrm/ui';
import { useDeferredValue, useId, useState } from 'react';
import { useApi, useLookups } from '@/hooks/use-api';

export function OrganizationPicker({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  const { organizations } = useLookups();
  return (
    <Field label="Organization">
      <Select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">None</option>
        {organizations.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </Select>
    </Field>
  );
}

/** Type to search. Names are matched back to a record when one is picked from the list. */
export function ContactPicker({
  value,
  current,
  onChange,
}: {
  value: string | null;
  current: Ref | null;
  onChange: (id: string | null) => void;
}) {
  const [text, setText] = useState(current?.name ?? '');
  const search = useDeferredValue(text);
  const { data } = useApi<Paged<ContactListItem>>('/contacts', { search, pageSize: 10 });
  const listId = useId();
  const labelOf = (c: ContactListItem) => (c.email ? `${c.fullName} (${c.email})` : c.fullName);
  return (
    <div>
      <Field label="Contact" hint={text && !value ? 'Pick a contact from the list' : undefined}>
        <Input
          list={listId}
          autoComplete="off"
          placeholder="Search contacts"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            onChange(data?.data.find((c) => labelOf(c) === e.target.value)?.id ?? null);
          }}
        />
      </Field>
      <datalist id={listId}>
        {data?.data.map((c) => (
          <option key={c.id} value={labelOf(c)} />
        ))}
      </datalist>
    </div>
  );
}
