export const CLICK_IDS = ['gclid', 'gbraid', 'wbraid'] as const;
export const UTM_KEYS = ['utmSource', 'utmMedium', 'utmCampaign', 'utmTerm', 'utmContent'] as const;

export interface Touch {
  gclid?: string | null;
  gbraid?: string | null;
  wbraid?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmTerm?: string | null;
  utmContent?: string | null;
  landingPageUrl?: string | null;
  referrerUrl?: string | null;
  googleLeadId?: string | null;
  occurredAt?: Date | null;
}

export const hasAttribution = (touch: Touch | null | undefined) =>
  !!touch &&
  [...CLICK_IDS, ...UTM_KEYS, 'landingPageUrl', 'referrerUrl', 'googleLeadId'].some((k) => touch[k as keyof Touch]);

/** Best guess at the ad platform, or null when nothing points to one. */
export function inferPlatform(touch: Touch | null | undefined): string | null {
  if (!touch) return null;
  if (touch.gclid || touch.gbraid || touch.wbraid || touch.googleLeadId) return 'google_ads';
  const source = touch.utmSource?.toLowerCase() ?? '';
  const paid = /cpc|ppc|paid/.test(touch.utmMedium?.toLowerCase() ?? '');
  if (/facebook|instagram|meta|^fb$|^ig$/.test(source)) return 'meta_ads';
  if (/bing|microsoft/.test(source) && paid) return 'microsoft_ads';
  if (/linkedin/.test(source) && paid) return 'linkedin_ads';
  if (/google/.test(source) && paid) return 'google_ads';
  return null;
}

type Identifiers = { gclid?: string; gbraid?: string; wbraid?: string; leadId?: string };

/**
 * Identifiers for one conversion, taken from the most recent touch that has any. They are never
 * combined across touches, because each set describes a single click.
 */
export function pickAdIdentifiers(newestFirst: readonly Touch[]): Identifiers | null {
  for (const t of newestFirst) {
    const ids: Identifiers = {};
    if (t.gclid) ids.gclid = t.gclid;
    if (t.gbraid) ids.gbraid = t.gbraid;
    if (t.wbraid) ids.wbraid = t.wbraid;
    if (t.googleLeadId) ids.leadId = t.googleLeadId;
    if (Object.keys(ids).length > 0) return ids;
  }
  return null;
}
