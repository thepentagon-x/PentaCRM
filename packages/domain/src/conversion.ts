import { createHash } from 'node:crypto';
import type { Milestone } from './stages';
import { addDays, dayIn, startOfDay } from './time';

// Formatting rules: https://developers.google.com/data-manager/api/devguides/concepts/formatting

/** All whitespace removed, lowercase; dots and plus suffixes dropped only for gmail.com and googlemail.com. */
export function formatEmailForGoogle(email: string): string | null {
  const value = email.replace(/\s+/g, '').toLowerCase();
  const at = value.lastIndexOf('@');
  if (at < 1 || at === value.length - 1) return null;
  let local = value.slice(0, at);
  const domain = value.slice(at + 1);
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    local = local.replace(/\+.*$/, '').replaceAll('.', '');
    if (!local) return null;
  }
  return `${local}@${domain}`;
}

export const sha256Hex = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');

export function hashedEmail(email: string | null | undefined): string | null {
  const formatted = email ? formatEmailForGoogle(email) : null;
  return formatted && sha256Hex(formatted);
}

/** Takes an E.164 number. Anything else is refused, because a wrong hash can never match. */
export function hashedPhone(e164: string | null | undefined): string | null {
  return e164 && /^\+[1-9]\d{6,14}$/.test(e164) ? sha256Hex(e164) : null;
}

/**
 * Stable for a lead and milestone. Google treats a repeated transaction ID as an adjustment, so this
 * is a second line of defence; the unique (lead, milestone) row is what prevents repeat uploads.
 */
export const conversionTransactionId = (leadId: string, milestone: Milestone) =>
  `penta-${leadId}-${milestone.toLowerCase().replace('_', '-')}`;

const MINUTE = 60_000;
export const STATUS_CHECK = {
  firstDelayMs: 30 * MINUTE,
  factor: 1.3,
  maxDelayMs: 60 * MINUTE,
  giveUpMs: 1440 * MINUTE,
};

/** Google's recommended polling: 30 minutes, then ×1.3 up to an hour. Null once 24 hours have passed. */
export function nextStatusCheck(submittedAt: Date, checksDone: number, now: Date): Date | null {
  const delay = Math.min(STATUS_CHECK.firstDelayMs * STATUS_CHECK.factor ** checksDone, STATUS_CHECK.maxDelayMs);
  const next = new Date(now.getTime() + delay);
  return next.getTime() - submittedAt.getTime() > STATUS_CHECK.giveUpMs ? null : next;
}

/** When a new conversion is sent: now, at the next full hour, or when the next day starts in the workspace. */
export function nextUpload(schedule: 'immediately' | 'hourly' | 'daily', now: Date, timezone: string): Date {
  if (schedule === 'hourly') return new Date((Math.floor(now.getTime() / (60 * MINUTE)) + 1) * 60 * MINUTE);
  if (schedule === 'daily') return startOfDay(addDays(dayIn(now, timezone), 1), timezone);
  return now;
}

/** Twice as long after each attempt, up to six hours. */
export const retryDelay = (attemptsMade: number, firstMinutes: number) =>
  Math.min(firstMinutes * 2 ** Math.max(0, attemptsMade - 1), 360) * MINUTE;

/** Why the recorded consent stops an upload, or null when it does not. Consent is never assumed. */
export function consentProblem(
  policy: 'require' | 'pass_on',
  adUserData: 'UNSPECIFIED' | 'GRANTED' | 'DENIED',
): string | null {
  if (adUserData === 'DENIED') return 'Not sent, because this person did not agree to it';
  if (adUserData === 'UNSPECIFIED' && policy === 'require')
    return 'No consent is recorded for this lead. If you have it, record it on the lead, then send again.';
  return null;
}
