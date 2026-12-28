import { expect, it } from 'vitest';
import * as contracts from './index';
import { composeInput, createLeadInput, httpUrl, leadListQuery, rangeQuery } from './index';

it('cleans lead input and refuses script links', () => {
  const lead = createLeadInput.parse({ fullName: ' Ana ', email: '', company: '  ' });
  expect(lead).toMatchObject({ fullName: 'Ana', email: null, company: null, allowDuplicate: false });
  expect(httpUrl.safeParse('javascript:alert(1)').success).toBe(false);
  expect(createLeadInput.safeParse({ fullName: 'A', dealValue: 10.13 }).success).toBe(true);
  expect(createLeadInput.safeParse({ fullName: 'A', dealValue: 10.123 }).success).toBe(false);
});
it('parses list queries and refuses unknown sorts and broken filters', () => {
  const filter = JSON.stringify({ match: 'all', conditions: [{ field: 'company', operator: 'contains', value: 'x' }] });
  expect(leadListQuery.parse({ filter, page: '2' })).toMatchObject({
    page: 2,
    sort: '-createdAt',
    filter: { match: 'all' },
  });
  expect(leadListQuery.safeParse({ sort: 'passwordHash' }).success).toBe(false);
  expect(leadListQuery.safeParse({ filter: '{' }).success).toBe(false);
});
it('requires a recipient only when sending, and dates only for a custom range', () => {
  expect(composeInput.safeParse({ to: [], send: false }).success).toBe(true);
  expect(composeInput.safeParse({ to: [], send: true }).success).toBe(false);
  expect(rangeQuery.safeParse({ range: 'custom' }).success).toBe(false);
});

it('keeps every patch schema free of defaults, so an edit changes only what it names', () => {
  const patches = Object.entries(contracts).filter(([name]) => /Patch$|^update.*Input$/.test(name));
  expect(patches.length).toBeGreaterThan(6);
  for (const [name, schema] of patches) {
    expect((schema as unknown as { parse: (v: unknown) => unknown }).parse({}), name).toEqual({});
  }
});
