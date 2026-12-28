export function money(value: number | null | undefined, currency: string, compact = false): string {
  if (value === null || value === undefined) return '–';
  return new Intl.NumberFormat('en', {
    style: 'currency',
    currency,
    notation: compact && Math.abs(value) >= 10_000 ? 'compact' : 'standard',
    maximumFractionDigits: compact || Number.isInteger(value) ? (compact && Math.abs(value) >= 10_000 ? 1 : 0) : 2,
  }).format(value);
}
export const number = (value: number) => new Intl.NumberFormat('en').format(value);
export const percent = (ratio: number) =>
  new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 }).format(ratio);

/** A plain day such as "2026-03-04" is shown as written, not shifted by time zone. */
export function date(value: string | null | undefined): string {
  if (!value) return '–';
  const isDay = value.length === 10;
  const d = new Date(isDay ? `${value}T00:00:00Z` : value);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString('en', {
    day: 'numeric',
    month: 'short',
    year: sameYear ? undefined : 'numeric',
    timeZone: isDay ? 'UTC' : undefined,
  });
}
export const dateTime = (value: string | null | undefined) =>
  value
    ? new Date(value).toLocaleString('en', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
    : '–';

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['day', 86_400],
  ['hour', 3600],
  ['minute', 60],
];
export function relative(value: string | null | undefined): string {
  if (!value) return '–';
  const seconds = (new Date(value).getTime() - Date.now()) / 1000;
  if (Math.abs(seconds) > 30 * 86_400) return date(value);
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size)
      return new Intl.RelativeTimeFormat('en', { numeric: 'auto' }).format(Math.round(seconds / size), unit);
  }
  return 'just now';
}
export function duration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  return m ? `${m} min ${seconds % 60} s` : `${seconds} s`;
}
export const fileSize = (bytes: number) =>
  bytes < 1_048_576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1_048_576).toFixed(1)} MB`;

const pad = (n: number) => String(n).padStart(2, '0');
/** For <input type="datetime-local">, which works in local time. */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export const fromLocalInput = (value: string) => (value ? new Date(value).toISOString() : null);
export const titleCase = (value: string) => {
  const words = value.toLowerCase().replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};
