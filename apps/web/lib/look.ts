import { appearance, DEFAULT_APPEARANCE } from '@pentacrm/contracts';
import { cookies } from 'next/headers';
import { LOOK_COOKIE } from './theme';

/** What this browser showed last, so a dark page does not flash white first. Checked, as anyone can edit a cookie. */
export async function lastLook() {
  try {
    return appearance.parse(JSON.parse((await cookies()).get(LOOK_COOKIE)?.value ?? ''));
  } catch {
    return DEFAULT_APPEARANCE;
  }
}
