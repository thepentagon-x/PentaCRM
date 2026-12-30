import { httpUrl } from '@pentacrm/contracts';
import type { CustomFieldDefinition, Prisma, RecordType, Tx } from '@pentacrm/database';
import { invalid } from '@pentacrm/domain';

export type CustomValues = Record<string, string | number | boolean | null>;
type Owner = { leadId: string } | { dealId: string } | { contactId: string } | { organizationId: string };

export const customInclude = {
  customValues: { where: { definition: { isActive: true } }, include: { definition: { select: { key: true } } } },
} as const;

export const customOut = (rows: { value: Prisma.JsonValue; definition: { key: string } }[]): CustomValues =>
  Object.fromEntries(rows.map((r) => [r.definition.key, r.value as string | number | boolean | null]));

/** The stored value, null when cleared, or an error message. */
export function check(
  d: Pick<CustomFieldDefinition, 'type' | 'options'>,
  raw: CustomValues[string],
): { value: string | number | boolean | null } | string {
  const value = typeof raw === 'string' ? raw.trim() : raw;
  if (value === null || value === '') return { value: null };
  switch (d.type) {
    case 'NUMBER': {
      const n = Number(value);
      return typeof value !== 'boolean' && Number.isFinite(n) ? { value: n } : 'Enter a number';
    }
    case 'BOOLEAN':
      return value === true || value === 'true'
        ? { value: true }
        : value === false || value === 'false'
          ? { value: false }
          : 'Choose yes or no';
    case 'DATE':
      return /^\d{4}-\d{2}-\d{2}$/.test(String(value)) && !Number.isNaN(Date.parse(String(value)))
        ? { value: String(value) }
        : 'Enter a date';
    case 'SELECT':
      return d.options.includes(String(value)) ? { value: String(value) } : 'Choose one of the options';
    case 'URL':
      return httpUrl.safeParse(value).success ? { value: String(value) } : 'Enter a web address';
    default:
      return { value: String(value) };
  }
}

/**
 * Validates and stores custom field values. Keys that are left out keep their value. With
 * `enforceRequired`, a new record must fill every required field.
 */
export async function saveCustomValues(
  tx: Tx,
  recordType: RecordType,
  owner: Owner,
  input: CustomValues | undefined,
  enforceRequired: boolean,
): Promise<void> {
  if (!input && !enforceRequired) return;
  const definitions = await tx.customFieldDefinition.findMany({ where: { recordType, isActive: true } });
  const errors: Record<string, string> = {};
  const known = new Set(definitions.map((d) => d.key));
  for (const key of Object.keys(input ?? {})) if (!known.has(key)) errors[key] = 'This field does not exist';
  const writes: { definitionId: string; value: string | number | boolean | null }[] = [];
  for (const d of definitions) {
    const given = input && Object.hasOwn(input, d.key);
    if (!given && !enforceRequired) continue;
    const result = check(d, given ? (input[d.key] ?? null) : null);
    if (typeof result === 'string') errors[d.key] = result;
    else if (result.value === null && d.isRequired) errors[d.key] = 'This field is required';
    else if (given) writes.push({ definitionId: d.id, value: result.value });
  }
  if (Object.keys(errors).length > 0) throw invalid('Check the highlighted fields', { customFields: errors });
  if (writes.length === 0) return;
  await tx.customFieldValue.deleteMany({
    where: { ...owner, definitionId: { in: writes.map((w) => w.definitionId) } },
  });
  await tx.customFieldValue.createMany({
    data: writes.flatMap((w) => (w.value === null ? [] : [{ ...owner, definitionId: w.definitionId, value: w.value }])),
  });
}
