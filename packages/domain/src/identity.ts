import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';

/**
 * For matching people. Deliberately does not apply Gmail's dot and plus rules: those belong to
 * Google uploads only (see conversion.ts).
 */
export function normalizeEmail(email: string | null | undefined): string | null {
  const value = email?.replace(/\s+/g, '').toLowerCase();
  return value && /^[^@]+@[^@]+\.[^@]+$/.test(value) ? value : null;
}

/** E.164, or null when the number is not valid for its country. */
export function normalizePhone(phone: string | null | undefined, defaultCountry: string): string | null {
  if (!phone) return null;
  const parsed = parsePhoneNumberFromString(phone, defaultCountry as CountryCode);
  return parsed?.isValid() ? parsed.number : null;
}

export type DuplicateReason = 'email' | 'phone';

interface Identity {
  emailNormalized: string | null;
  phoneNormalized: string | null;
}

export function duplicateReasons(a: Identity, b: Identity): DuplicateReason[] {
  const reasons: DuplicateReason[] = [];
  if (a.emailNormalized && a.emailNormalized === b.emailNormalized) reasons.push('email');
  if (a.phoneNormalized && a.phoneNormalized === b.phoneNormalized) reasons.push('phone');
  return reasons;
}
