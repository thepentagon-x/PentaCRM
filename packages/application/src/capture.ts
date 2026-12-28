/** Turning what websites and ad platforms send into the CRM's own lead fields. */
import { httpUrl } from '@pentacrm/contracts';
import type { IncomingLead } from '@pentacrm/connector-sdk';
import type { Tx } from '@pentacrm/database';
import { hasAttribution, inferPlatform, normalizeEmail, type Touch } from '@pentacrm/domain';
import type { Ctx } from './context';
import type { CustomValues } from './custom-fields';
import { createLeadIn, type CreateLead, type CreateLeadOptions } from './leads';

/** Names used in addresses, cookies and hidden fields, and where each value is kept. */
const ATTRIBUTION = {
  gclid: 'gclid',
  gbraid: 'gbraid',
  wbraid: 'wbraid',
  utm_source: 'utmSource',
  utm_medium: 'utmMedium',
  utm_campaign: 'utmCampaign',
  utm_term: 'utmTerm',
  utm_content: 'utmContent',
  landing_page: 'landingPageUrl',
  referrer: 'referrerUrl',
} as const satisfies Record<string, keyof Touch>;
export const ATTRIBUTION_KEYS = Object.keys(ATTRIBUTION);

const YEAR = 365 * 86_400_000;
/** Reads one visit. Anything unusable is dropped, because a bad tracking value must not cost a lead. */
export function touchFrom(values: Record<string, unknown> | undefined, now = new Date()): Touch | undefined {
  if (!values) return undefined;
  const touch: Touch = {};
  for (const [name, key] of Object.entries(ATTRIBUTION)) {
    const value = values[name];
    if (typeof value !== 'string' || !value.trim()) continue;
    if (key === 'landingPageUrl' || key === 'referrerUrl') {
      if (httpUrl.safeParse(value).success) touch[key] = value;
    } else touch[key] = value.trim().slice(0, 500);
  }
  const at = typeof values.at === 'string' ? new Date(values.at) : null;
  const age = at ? now.getTime() - at.getTime() : NaN;
  if (at && age >= 0 && age < YEAR) touch.occurredAt = at;
  return hasAttribution(touch) ? touch : undefined;
}

/**
 * The campaign a lead came from. One that is not known yet is added when an ad platform is behind it,
 * so reports work without anyone keeping a list.
 */
export async function campaignFor(
  tx: Tx,
  from: { platform: string | null; externalId?: string | null; name?: string | null },
): Promise<string | null> {
  const name = from.name?.trim().slice(0, 160) || (from.externalId ? `Campaign ${from.externalId}` : null);
  if (!name) return null;
  const find = () =>
    tx.campaign.findFirst({
      where: {
        ...(from.platform ? { platform: from.platform } : {}),
        OR: [
          ...(from.externalId ? [{ externalId: from.externalId }] : []),
          { name: { equals: name, mode: 'insensitive' as const } },
        ],
      },
      select: { id: true },
    });
  const known = await find();
  if (known || !from.platform) return known?.id ?? null;
  await tx.campaign.createMany({
    data: [{ platform: from.platform, name, externalId: from.externalId }],
    skipDuplicates: true,
  });
  return (await find())?.id ?? null;
}

export interface CapturedLead {
  fullName: string | null;
  email: string | null;
  phone: string | null;
  company: string | null;
  jobTitle: string | null;
  description?: string | null;
  submittedAt?: Date | null;
  sourceKey: string;
  adPlatform?: string | null;
  campaign?: { externalId: string; name: string | null } | null;
  adGroup?: string | null;
  ownerId?: string | null;
  firstTouch?: Touch;
  lastTouch?: Touch;
  consent?: { adUserData?: boolean; adPersonalization?: boolean };
  customFields?: CustomValues;
  tags?: string[];
}
/** Lead fields that an answer from an outside form can fill. Custom fields are `cf_` and their key. */
export const MAPPABLE = ['fullName', 'email', 'phone', 'company', 'jobTitle'] as const;
const consentOf = (given: boolean | undefined) => (given === undefined ? undefined : given ? 'GRANTED' : 'DENIED');
const cut = (value: string | null | undefined, length: number) => value?.trim().slice(0, length) || undefined;

/** The path every automatic source shares. It ends in the same service as a lead added by hand. */
export async function captureLeadIn(
  tx: Tx,
  ctx: Ctx,
  lead: CapturedLead,
  options: Pick<CreateLeadOptions, 'activity' | 'isDemo'>,
) {
  const last = lead.lastTouch ?? lead.firstTouch;
  const platform = lead.adPlatform ?? inferPlatform(last);
  const source = await tx.leadSource.findFirst({ where: { key: lead.sourceKey }, select: { id: true } });
  // Someone who has left must not cause the lead to be refused. It arrives without an owner instead.
  const owner = lead.ownerId
    ? await tx.user.findFirst({ where: { id: lead.ownerId, status: 'ACTIVE' }, select: { id: true } })
    : null;
  const campaignId = await campaignFor(tx, {
    platform,
    externalId: lead.campaign?.externalId,
    name: lead.campaign?.name ?? (lead.campaign ? null : last?.utmCampaign),
  });
  // An address that cannot work is kept where a person will read it.
  const email = normalizeEmail(lead.email) ? lead.email?.trim() : undefined;
  const notes = [lead.description?.trim(), lead.email && !email ? `Email as entered: ${lead.email}` : null];
  const now = new Date();
  const submitted = lead.submittedAt && lead.submittedAt <= now ? lead.submittedAt : now;
  const input: CreateLead = {
    fullName: cut(lead.fullName, 160) ?? cut(email ?? lead.phone, 160) ?? 'Unknown',
    email,
    phone: cut(lead.phone, 40),
    company: cut(lead.company, 160),
    jobTitle: cut(lead.jobTitle, 120),
    description: cut(notes.filter(Boolean).join('\n'), 5000),
    sourceId: source?.id,
    campaignId,
    adPlatform: cut(platform, 60),
    adGroup: cut(lead.adGroup, 160),
    enquiredAt: submitted.toISOString(),
    ownerId: owner?.id ?? null,
    adUserDataConsent: consentOf(lead.consent?.adUserData),
    adPersonalizationConsent: consentOf(lead.consent?.adPersonalization),
    customFields: lead.customFields,
    tags: lead.tags,
    allowDuplicate: false,
  };
  return createLeadIn(tx, ctx, input, {
    ...options,
    onDuplicate: 'flag',
    firstTouch: lead.firstTouch,
    lastTouch: lead.lastTouch,
  });
}

/** A lead as a connector describes it, with an admin's choice of where the other answers go. */
export async function fromConnector(
  tx: Tx,
  { answers, source, touch, ...lead }: IncomingLead,
  mapping: Record<string, string> = {},
): Promise<CapturedLead> {
  // A custom field can be removed after it was chosen. Its answer is then kept in the description.
  const custom = await tx.customFieldDefinition.findMany({
    where: { recordType: 'LEAD', isActive: true },
    select: { key: true },
  });
  const known: Partial<Record<(typeof MAPPABLE)[number], string>> = {};
  const customFields: CustomValues = {};
  const rest: string[] = [];
  for (const { key, question, answer } of answers) {
    const target = Object.hasOwn(mapping, key) ? mapping[key] : undefined;
    const core = MAPPABLE.find((f) => f === target);
    const field = custom.find((f) => `cf_${f.key}` === target);
    if (core) known[core] = answer;
    else if (field) customFields[field.key] = answer;
    else rest.push(`${question}: ${answer}`);
  }
  return {
    ...lead,
    ...known,
    customFields,
    sourceKey: source,
    description: rest.join('\n'),
    lastTouch: { ...touch, occurredAt: lead.submittedAt },
  };
}
