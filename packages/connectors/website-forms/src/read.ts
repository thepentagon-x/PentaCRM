/** Makes sense of whatever a form sends. It knows usual names of fields, and no particular form. */
import { ProviderError, type IncomingLead } from '@pentacrm/connector-sdk';

type Entry = { key: string; label: string; value: string };

/** `Full Name`, `full_name` and `fullName` are the same field. */
const plain = (key: string) => key.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const titled = (key: string) =>
  key
    .replace(/(\p{Ll}|\p{N})(\p{Lu})/gu, '$1 $2')
    .replace(/[_\-.\s]+/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/^\p{L}/u, (c) => c.toUpperCase());

/** PostgreSQL cannot store this character, and half a surrogate pair is not valid JSON for it either. */
const storable = (text: string) => text.toWellFormed().replaceAll('\0', '');
export function cleaned(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return storable(value);
  if (value === null || typeof value !== 'object') return value ?? null;
  if (depth > 20) return '…';
  if (Array.isArray(value)) return value.map((v) => cleaned(v, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [storable(k), cleaned(v, depth + 1)]));
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
/** Objects that only hold the fields, so their own name means nothing. */
const WRAPPERS = new Set(
  (
    'data extradata fields values formdata formfields customfields custom submission answers responses payload lead ' +
    'contact attribution tracking metadata meta'
  ).split(' '),
);
const UTM_GROUP = /^utm(s|params|parameters|data|tags)?$/;
const MAX_DEPTH = 6;
const MAX_FIELDS = 500;
/** The name of an object is repeated for each of its fields, so a long one is shortened there. */
const MAX_PREFIX = 200;

/** Every filled value with its name. `utm: { source }` becomes `utm source`, and blanks disappear. */
function entriesOf(input: Record<string, unknown>): Entry[] {
  const found: (Entry & { depth: number })[] = [];
  const add = (key: string, label: string, value: unknown, depth: number): void => {
    if (found.length > MAX_FIELDS)
      throw new ProviderError('rejected', `Send at most ${MAX_FIELDS} filled fields at once`);
    if (value === null || value === undefined) return;
    if (Array.isArray(value)) {
      // Some form builders send a list of { name, value }.
      const pairs = value.filter(isObject).flatMap((item) => {
        const name = [item.name, item.key, item.id, item.label].find((v) => typeof v === 'string' && v.trim());
        return typeof name === 'string' && 'value' in item
          ? [
              {
                name,
                label: typeof item.label === 'string' && item.label.trim() ? item.label : name,
                value: item.value,
              },
            ]
          : [];
      });
      if (pairs.length > 0 && pairs.length === value.length)
        for (const pair of pairs)
          add(pair.name, pair.label === pair.name ? titled(pair.name) : pair.label, pair.value, depth + 1);
      else {
        const text = value
          .filter((v) => v !== null && v !== undefined && v !== '')
          .map((v) => (typeof v === 'object' ? JSON.stringify(v) : String(v).trim()))
          .filter(Boolean)
          .join(', ');
        if (text) found.push({ key, label, value: text, depth });
      }
    } else if (isObject(value)) {
      if (depth >= MAX_DEPTH) return void found.push({ key, label, value: JSON.stringify(value), depth });
      const name = plain(key);
      for (const [child, inner] of Object.entries(value)) {
        const within =
          !key || WRAPPERS.has(name) || (UTM_GROUP.test(name) && plain(child).startsWith('utm'))
            ? child
            : `${UTM_GROUP.test(name) ? 'utm' : key.slice(0, MAX_PREFIX)} ${child}`;
        add(within, titled(within), inner, depth + 1);
      }
    } else {
      const text = String(value).trim();
      if (text) found.push({ key, label, value: text, depth });
    }
  };
  add('', '', input, 0);
  // Outer values win over the same name further inside, as in Pentaform.
  return found.sort((a, b) => a.depth - b.depth).map(({ depth: _depth, ...entry }) => entry);
}

const names = (list: string) => list.split(' ');
const FIELDS = {
  fullName: names('fullname name yourname contactname leadname customername clientname'),
  firstName: names('firstname fname givenname forename namefirst'),
  lastName: names('lastname lname surname familyname namelast'),
  email: names('email emailaddress youremail mail workemail businessemail useremail contactemail'),
  phone: names(
    'phone phonenumber mobile mobilenumber mobilephone telephone tel yourphone contactnumber contactphone cell ' +
      'cellphone whatsapp whatsappnumber workphone',
  ),
  company: names('company companyname organization organisation organizationname organisationname businessname'),
  jobTitle: names('jobtitle designation'),
  message: names('message yourmessage messagebody comment comments enquiry inquiry description'),
  source: names('source leadsource'),
  form: names('formname formtype formtitle form formid'),
  adPlatform: names('adplatform'),
  adGroup: names('adgroup adgroupname adset adsetname'),
  campaignName: names('campaign campaignname'),
  campaignId: names('campaignid'),
  submittedAt: names('submittedat submissiondate submissiontime submitteddate timestamp createdat'),
  adUserData: names('aduserdata aduserdataconsent consentaduserdata'),
  adPersonalization: names('adpersonalization adpersonalizationconsent consentadpersonalization'),
} as const;
/** Kept with the visit. The names on the left are the ones the CRM uses in addresses and hidden fields. */
const VISIT = {
  utm_source: names('utmsource'),
  utm_medium: names('utmmedium'),
  utm_campaign: names('utmcampaign'),
  utm_term: names('utmterm utmkeyword'),
  utm_content: names('utmcontent'),
  gclid: names('gclid'),
  gbraid: names('gbraid'),
  wbraid: names('wbraid'),
  landing_page: names('landingpage landingpageurl landingurl'),
  referrer: names('referrer referrerurl referer refererurl httpreferer'),
} as const;
/** The CRM's own limits. A longer value is shortened there and kept whole among the answers. */
const LIMITS: Partial<Record<keyof typeof FIELDS | keyof typeof VISIT, number>> = {
  fullName: 160,
  email: 254,
  phone: 40,
  company: 160,
  jobTitle: 120,
  adGroup: 160,
};
const VISIT_LIMIT = 500;
const ADDRESS_LIMIT = 2000;

/** Only a clear yes or no counts. Anything else stays visible as an answer and is never read as consent. */
const consent = (value: string | null) =>
  value && /^(true|granted)$/i.test(value) ? true : value && /^(false|denied)$/i.test(value) ? false : undefined;
/** Only unmistakable dates. 01/02/2026 means two different days, so it stays an answer. */
function momentOf(value: string): Date | null {
  if (!/^(\d{13}|\d{4}-\d{2}-\d{2}([T ].*)?)$/.test(value)) return null;
  const date = new Date(/^\d{13}$/.test(value) ? Number(value) : value);
  return date.getFullYear() >= 2000 && date <= new Date() ? date : null;
}
const isAddress = (value: string) => /^https?:\/\//i.test(value) && URL.canParse(value);

/** What lists and filters show of a submission. Names of fields only, not what was written in them. */
export function labelsOf(input: Record<string, unknown>) {
  const entries = entriesOf(input);
  const first = (wanted: readonly string[]) =>
    wanted
      .map((name) => entries.find((e) => plain(e.key) === name))
      .find((e) => e)
      ?.value.slice(0, 300)
      .toWellFormed() ?? null;
  return {
    formType: first(FIELDS.form),
    source: first(FIELDS.source),
    fields: [...new Set(entries.map((e) => e.key))],
  };
}

export function toLead(input: Record<string, unknown>): IncomingLead {
  const entries = entriesOf(input);
  const used = new Set<Entry>();
  const pick = (wanted: readonly string[], limit = Infinity, fits: (value: string) => boolean = () => true) => {
    for (const name of wanted) {
      const entry = entries.find((e) => plain(e.key) === name && !used.has(e) && fits(e.value));
      if (!entry) continue;
      if (entry.value.length <= limit) used.add(entry);
      return entry.value.slice(0, limit);
    }
    return null;
  };
  const take = (field: keyof typeof FIELDS, fits?: (value: string) => boolean) =>
    pick(FIELDS[field], LIMITS[field], fits);

  const whole = take('fullName');
  const parts = whole ? [] : [take('firstName'), take('lastName')].filter((p) => p !== null);
  const visit = Object.fromEntries(
    Object.entries(VISIT).map(([name, wanted]) => [
      name,
      name === 'landing_page' || name === 'referrer'
        ? pick(wanted, ADDRESS_LIMIT, isAddress)
        : pick(wanted, VISIT_LIMIT),
    ]),
  );
  const platform = take('adPlatform', (v) => v.length <= 60);
  const at = take('submittedAt', (v) => momentOf(v) !== null);
  const isYesOrNo = (v: string) => consent(v) !== undefined;
  const lead = {
    fullName: whole ?? (parts.length > 0 ? parts.join(' ').slice(0, 160) : null),
    email: take('email'),
    phone: take('phone'),
    company: take('company'),
    jobTitle: take('jobTitle'),
    description: take('message'),
    sourceName: take('source'),
    form: take('form', (v) => v.length <= 120),
    adGroup: take('adGroup'),
    consent: {
      adUserData: consent(take('adUserData', isYesOrNo)),
      adPersonalization: consent(take('adPersonalization', isYesOrNo)),
    },
  };
  const campaign = { externalId: take('campaignId', (v) => v.length <= 100), name: take('campaignName') };
  // Whether a campaign can be linked depends on what the CRM knows, so its name always stays readable as well.
  for (const entry of entries)
    if ([...FIELDS.campaignName, ...FIELDS.campaignId].includes(plain(entry.key))) used.delete(entry);
  return {
    ...lead,
    source: 'website',
    adPlatform: platform ? platform.toLowerCase().replace(/[\s-]+/g, '_') : null,
    campaign: campaign.externalId || campaign.name ? campaign : null,
    submittedAt: at ? momentOf(at) : null,
    touch: {},
    visit,
    matchFields: true,
    answers: entries
      // Written by the database behind a form, not by a person.
      .filter((e) => !used.has(e) && !['__v', '_id'].includes(e.key))
      .map(({ key, label, value }) => ({ key, question: label || titled(key), answer: value })),
  };
}
