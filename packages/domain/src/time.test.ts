import { expect, test } from 'vitest';
import { dayIn, resolveRange, startOfDay } from './time';

test('a day starts at local midnight, also when the clocks change', () => {
  expect(startOfDay('2026-01-15', 'America/New_York').toISOString()).toBe('2026-01-15T05:00:00.000Z');
  expect(startOfDay('2026-07-15', 'America/New_York').toISOString()).toBe('2026-07-15T04:00:00.000Z');
  // Clocks go forward at 02:00 on 8 March 2026.
  expect(startOfDay('2026-03-08', 'America/New_York').toISOString()).toBe('2026-03-08T05:00:00.000Z');
  expect(startOfDay('2026-03-09', 'America/New_York').toISOString()).toBe('2026-03-09T04:00:00.000Z');
  expect(startOfDay('2026-01-15', 'Asia/Kolkata').toISOString()).toBe('2026-01-14T18:30:00.000Z');
  expect(dayIn(new Date('2026-01-01T03:00:00.500Z'), 'America/New_York')).toBe('2025-12-31');
});

test('report periods', () => {
  const now = new Date('2026-05-20T15:00:00Z'); // a Wednesday
  const range = (r: Parameters<typeof resolveRange>[0]) => {
    const x = resolveRange(r, now, 'UTC');
    return [x.from, x.to, x.previous.from].map((d) => d.toISOString().slice(0, 16));
  };
  expect(range({ range: 'today' })).toEqual(['2026-05-20T00:00', '2026-05-20T15:00', '2026-05-19T09:00']);
  expect(range({ range: 'yesterday' })).toEqual(['2026-05-19T00:00', '2026-05-20T00:00', '2026-05-18T00:00']);
  expect(range({ range: 'this_week' })[0]).toBe('2026-05-18T00:00');
  expect(range({ range: 'this_month' })[0]).toBe('2026-05-01T00:00');
  expect(range({ range: 'previous_month' }).slice(0, 2)).toEqual(['2026-04-01T00:00', '2026-05-01T00:00']);
  expect(range({ range: 'this_quarter' })[0]).toBe('2026-04-01T00:00');
  expect(range({ range: 'custom', from: '2026-02-01', to: '2026-02-28' })).toEqual([
    '2026-02-01T00:00',
    '2026-03-01T00:00',
    '2026-01-04T00:00',
  ]);
});
