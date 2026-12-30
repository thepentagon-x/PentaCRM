const DAY = 86_400_000;

/** Milliseconds a zone is ahead of UTC at an instant. */
function offsetAt(at: number, timezone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
      .formatToParts(at)
      .map((p) => [p.type, Number(p.value)]),
  );
  const { year = 0, month = 1, day = 1, hour = 0, minute = 0, second = 0 } = parts;
  return Date.UTC(year, month - 1, day, hour, minute, second) - Math.floor(at / 1000) * 1000;
}

/** The calendar day in a zone, as YYYY-MM-DD. */
export const dayIn = (at: Date, timezone: string): string =>
  new Date(at.getTime() + offsetAt(at.getTime(), timezone)).toISOString().slice(0, 10);

/** The instant of a time on the clock in a zone, written as YYYY-MM-DDTHH:mm. */
export function instantOf(local: string, timezone: string): Date {
  const wall = Date.parse(`${local}:00Z`);
  const first = wall - offsetAt(wall, timezone);
  // Asked again at the result, because the clocks may change between the two instants.
  return new Date(wall - offsetAt(first, timezone));
}

/** The instant a calendar day starts in a zone. */
export const startOfDay = (day: string, timezone: string): Date => instantOf(`${day}T00:00`, timezone);

/** The time on the clock in a zone, as YYYY-MM-DDTHH:mm. */
export const localTime = (at: Date, timezone: string): string =>
  new Date(at.getTime() + offsetAt(at.getTime(), timezone)).toISOString().slice(0, 16);

export const addDays = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

export type RangePreset =
  'today' | 'yesterday' | 'this_week' | 'this_month' | 'previous_month' | 'this_quarter' | 'custom';

export interface DateRange {
  from: Date;
  /** Exclusive. */
  to: Date;
}

/** Report periods in the workspace's time zone. Weeks start on Monday; running periods end now. */
export function resolveRange(
  input: { range: RangePreset; from?: string; to?: string },
  now: Date,
  timezone: string,
): DateRange & { previous: DateRange } {
  const today = dayIn(now, timezone);
  const start = (day: string) => startOfDay(day, timezone);
  const month = `${today.slice(0, 8)}01`;
  let from: Date;
  let to = now;
  switch (input.range) {
    case 'today':
      from = start(today);
      break;
    case 'yesterday':
      from = start(addDays(today, -1));
      to = start(today);
      break;
    case 'this_week':
      from = start(addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7)));
      break;
    case 'this_month':
      from = start(month);
      break;
    case 'previous_month':
      from = start(`${addDays(month, -1).slice(0, 8)}01`);
      to = start(month);
      break;
    case 'this_quarter': {
      const first = Math.floor((Number(today.slice(5, 7)) - 1) / 3) * 3 + 1;
      from = start(`${today.slice(0, 5)}${String(first).padStart(2, '0')}-01`);
      break;
    }
    case 'custom':
      from = start(input.from ?? today);
      to = start(addDays(input.to ?? today, 1));
  }
  return { from, to, previous: { from: new Date(from.getTime() - (to.getTime() - from.getTime())), to: from } };
}
