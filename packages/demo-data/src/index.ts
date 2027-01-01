/**
 * Fictional data for the demo workspace. Deterministic for a given `now`, with dates relative to it
 * so dashboards always look current. Emails use example.com; phones use reserved 555-01xx numbers.
 */
export const DEMO_USERS = [
  { key: 'admin', name: 'Amara Osei', email: 'admin@pentacrm.example.com', role: 'admin', team: null },
  { key: 'manager', name: 'Daniel Reyes', email: 'manager@pentacrm.example.com', role: 'manager', team: 'North' },
  { key: 'priya', name: 'Priya Nair', email: 'priya@pentacrm.example.com', role: 'sales', team: 'North' },
  { key: 'tom', name: 'Tom Becker', email: 'tom@pentacrm.example.com', role: 'sales', team: 'North' },
  { key: 'lena', name: 'Lena Fischer', email: 'lena@pentacrm.example.com', role: 'sales', team: 'South' },
  { key: 'marcus', name: 'Marcus Hale', email: 'marcus@pentacrm.example.com', role: 'sales', team: 'South' },
] as const;
export type DemoUserKey = (typeof DEMO_USERS)[number]['key'];
export const DEMO_TEAMS = ['North', 'South'] as const;

export const LEAD_STAGES = [
  { key: 'new', name: 'New', color: 'gray', category: 'OPEN', metricKey: null, requiredFields: [] },
  { key: 'contacted', name: 'Contacted', color: 'blue', category: 'OPEN', metricKey: 'contacted', requiredFields: [] },
  { key: 'qualified', name: 'Qualified', color: 'violet', category: 'QUALIFIED', metricKey: null, requiredFields: [] },
  {
    key: 'meeting',
    name: 'Site Visit / Meeting',
    color: 'amber',
    category: 'OPEN',
    metricKey: 'meeting',
    requiredFields: [],
  },
  { key: 'won', name: 'Closed Won', color: 'green', category: 'WON', metricKey: null, requiredFields: ['dealValue'] },
  { key: 'lost', name: 'Closed Lost', color: 'red', category: 'LOST', metricKey: null, requiredFields: ['lostReason'] },
  {
    key: 'not_qualified',
    name: 'Not Qualified',
    color: 'pink',
    category: 'NOT_QUALIFIED',
    metricKey: null,
    requiredFields: [],
  },
] as const;
export type LeadStageKey = (typeof LEAD_STAGES)[number]['key'];

export const DEAL_STAGES = [
  { key: 'discovery', name: 'Discovery', color: 'gray', category: 'OPEN', probability: 10 },
  { key: 'proposal', name: 'Proposal', color: 'blue', category: 'OPEN', probability: 40 },
  { key: 'negotiation', name: 'Negotiation', color: 'amber', category: 'OPEN', probability: 70 },
  { key: 'won', name: 'Won', color: 'green', category: 'WON', probability: 100 },
  { key: 'lost', name: 'Lost', color: 'red', category: 'LOST', probability: 0 },
] as const;
export type DealStageKey = (typeof DEAL_STAGES)[number]['key'];

export const SOURCES = [
  { key: 'website', name: 'Website form' },
  { key: 'google_lead_form', name: 'Google lead form' },
  { key: 'meta_lead_ads', name: 'Meta lead ads' },
  { key: 'whatsapp', name: 'WhatsApp' },
  { key: 'phone', name: 'Phone call' },
  { key: 'email', name: 'Incoming email' },
  { key: 'import', name: 'File import' },
  { key: 'referral', name: 'Referral' },
  { key: 'manual', name: 'Added by hand' },
] as const;
export type SourceKey = (typeof SOURCES)[number]['key'];

export const CAMPAIGNS = [
  {
    key: 'search',
    name: 'Search: office fit-out',
    platform: 'google_ads',
    externalId: '20111000001',
    budget: 9000,
    utm: 'office-fit-out',
  },
  {
    key: 'pmax',
    name: 'Performance Max: Q4',
    platform: 'google_ads',
    externalId: '20111000002',
    budget: 6500,
    utm: 'pmax-q4',
  },
  {
    key: 'meta',
    name: 'Workspace makeover',
    platform: 'meta_ads',
    externalId: '6010001',
    budget: 4000,
    utm: 'workspace-makeover',
  },
  {
    key: 'linkedin',
    name: 'Facilities managers',
    platform: 'linkedin_ads',
    externalId: '7010001',
    budget: 3000,
    utm: 'facilities',
  },
] as const;
export type CampaignKey = (typeof CAMPAIGNS)[number]['key'];

export const TAGS = [
  { name: 'Priority', color: 'red' },
  { name: 'Multi-site', color: 'blue' },
  { name: 'Referral partner', color: 'teal' },
  { name: 'Budget approved', color: 'green' },
] as const;

export const ORGANIZATIONS = [
  ['Harbor & Finch', 'Architecture', 'Boston', '11-50'],
  ['Northwind Dental Group', 'Healthcare', 'Chicago', '51-200'],
  ['Calder Freight', 'Logistics', 'Houston', '201-500'],
  ['Juniper Coworking', 'Real estate', 'Denver', '11-50'],
  ['Stellan Robotics', 'Manufacturing', 'Pittsburgh', '51-200'],
  ['Maple Street Schools', 'Education', 'Portland', '201-500'],
  ['Orchid Hotels', 'Hospitality', 'Miami', '501-1000'],
  ['Pike & Rowan Law', 'Legal', 'Philadelphia', '11-50'],
  ['Kestrel Energy', 'Energy', 'Dallas', '501-1000'],
  ['Bluebell Foods', 'Food and drink', 'Minneapolis', '51-200'],
  ['Tern Analytics', 'Software', 'Seattle', '11-50'],
  ['Granite Peak Bank', 'Finance', 'Salt Lake City', '1000+'],
  ['Solace Clinics', 'Healthcare', 'Atlanta', '201-500'],
  ['Fernway Retail', 'Retail', 'Columbus', '201-500'],
] as const;

const FIRST = [
  'Nadia',
  'Owen',
  'Grace',
  'Hassan',
  'Elena',
  'Victor',
  'Mei',
  'Jonah',
  'Ruth',
  'Diego',
  'Freya',
  'Kwame',
  'Isla',
  'Tariq',
  'Clara',
  'Ravi',
  'Hugo',
  'Leila',
  'Noah',
  'Ingrid',
  'Samuel',
  'Aisha',
  'Peter',
  'Yuki',
];
const LAST = [
  'Whitman',
  'Alvarez',
  'Chowdhury',
  'Lindqvist',
  'Moreau',
  'Okafor',
  'Petrov',
  'Sandoval',
  'Tanaka',
  'Ueda',
  'Vance',
  'Yusuf',
  'Abbott',
  'Brennan',
  'Castillo',
  'Dunmore',
  'Eriksen',
];
const TITLES = [
  'Operations Manager',
  'Facilities Lead',
  'Managing Director',
  'Office Manager',
  'Head of Property',
  'Founder',
];
const NEEDS = [
  'Refitting two floors before the lease renewal.',
  'Wants a quote for meeting rooms and acoustic panels.',
  'Comparing three suppliers. Decision expected this quarter.',
  'New site opening. Needs furniture and installation.',
  'Asked for case studies from similar projects.',
];
const LOST_REASONS = ['Chose a competitor', 'Budget cut', 'No response', 'Project postponed'];

/** Small seeded generator (mulberry32), so every run gives the same people. */
export function random(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface DemoLead {
  index: number;
  fullName: string;
  email: string;
  phone: string;
  jobTitle: string;
  organizationIndex: number;
  source: SourceKey;
  campaign: CampaignKey | null;
  gclid: string | null;
  stage: LeadStageKey;
  /** Stages passed through, oldest first, ending with `stage`. */
  journey: { stage: LeadStageKey; at: Date }[];
  owner: DemoUserKey | null;
  value: number | null;
  createdAt: Date;
  expectedCloseDate: Date | null;
  followUpAt: Date | null;
  tags: string[];
  need: string;
  lostReason: string | null;
  deal: DealStageKey | null;
}

const DAY = 86_400_000;
const PATHS: Record<LeadStageKey, LeadStageKey[]> = {
  new: ['new'],
  contacted: ['new', 'contacted'],
  qualified: ['new', 'contacted', 'qualified'],
  meeting: ['new', 'contacted', 'qualified', 'meeting'],
  won: ['new', 'contacted', 'qualified', 'meeting', 'won'],
  lost: ['new', 'contacted', 'lost'],
  not_qualified: ['new', 'contacted', 'not_qualified'],
};
const STAGE_MIX: LeadStageKey[] = [
  'new',
  'contacted',
  'qualified',
  'won',
  'contacted',
  'meeting',
  'lost',
  'new',
  'qualified',
  'won',
  'not_qualified',
  'meeting',
];
const SOURCE_MIX: SourceKey[] = [
  'website',
  'google_lead_form',
  'website',
  'meta_lead_ads',
  'referral',
  'website',
  'phone',
  'google_lead_form',
  'email',
  'whatsapp',
  'website',
  'manual',
];
const SELLERS: DemoUserKey[] = ['priya', 'tom', 'lena', 'marcus'];

export function demoLeads(now: Date, count = 72): DemoLead[] {
  const rnd = random(20260101);
  const pick = <T>(list: readonly T[]) => list[Math.floor(rnd() * list.length)] as T;
  return Array.from({ length: count }, (_, i) => {
    const first = FIRST[i % FIRST.length] as string;
    const last = LAST[(i * 5 + Math.floor(i / 24)) % LAST.length] as string;
    const stage = STAGE_MIX[i % STAGE_MIX.length] as LeadStageKey;
    const source = SOURCE_MIX[Math.floor(rnd() * SOURCE_MIX.length)] as SourceKey;
    // Fresh leads are recent; finished ones have had time to move.
    const ageDays = stage === 'new' ? rnd() * 6 : 4 + rnd() ** 1.6 * 85;
    const createdAt = new Date(now.getTime() - ageDays * DAY);
    const path = PATHS[stage];
    const journey = path.map((key, step) => ({
      stage: key,
      at: new Date(createdAt.getTime() + (step / path.length) * ageDays * DAY * 0.85),
    }));
    const campaign: CampaignKey | null =
      source === 'google_lead_form'
        ? 'search'
        : source === 'meta_lead_ads'
          ? 'meta'
          : source === 'website'
            ? pick(['search', 'pmax', 'linkedin', null] as const)
            : null;
    const open = stage !== 'won' && stage !== 'lost' && stage !== 'not_qualified';
    const qualified = path.includes('qualified');
    const organizationIndex = Math.floor(rnd() * ORGANIZATIONS.length);
    return {
      index: i,
      fullName: `${first} ${last}`,
      email: `${first}.${last}.${i + 1}@example.com`.toLowerCase(),
      phone: `+1 ${['617', '312', '713', '303', '206'][i % 5]} 555 ${String(100 + i).padStart(4, '0')}`,
      jobTitle: pick(TITLES),
      organizationIndex,
      source,
      campaign,
      gclid: campaign === 'search' || campaign === 'pmax' ? `demo-gclid-${String(i + 1).padStart(4, '0')}` : null,
      stage,
      journey,
      owner: stage === 'new' && i % 24 === 0 ? null : (SELLERS[Math.floor(rnd() * SELLERS.length)] as DemoUserKey),
      value: qualified || rnd() > 0.5 ? Math.round((4 + rnd() * 76) * 10) * 100 : null,
      createdAt,
      expectedCloseDate: open && qualified ? new Date(now.getTime() + (5 + rnd() * 50) * DAY) : null,
      followUpAt: open && rnd() > 0.35 ? new Date(now.getTime() + (rnd() * 12 - 4) * DAY) : null,
      tags: TAGS.filter(() => rnd() > 0.82).map((t) => t.name),
      need: pick(NEEDS),
      lostReason: stage === 'lost' ? pick(LOST_REASONS) : null,
      deal:
        qualified && i % 2 === 0
          ? stage === 'won'
            ? 'won'
            : pick(['discovery', 'proposal', 'negotiation'] as const)
          : null,
    };
  });
}

export const TASK_TITLES = [
  'Send the proposal',
  'Call to confirm the site visit',
  'Prepare the fit-out quote',
  'Share two case studies',
  'Check the budget with finance',
  'Book the measurement visit',
];
export const NOTE_BODIES = [
  'Prefers email. In the office Tuesday to Thursday.',
  'The landlord must approve any wall changes. Ask for the building rules.',
  'Budget is agreed in principle. Finance signs off above $25,000.',
  'Has used a competitor before and was unhappy with the delivery time.',
];
export const EMAIL_EXCHANGES = [
  {
    subject: 'Quote for the second floor',
    inbound:
      'Hello,\n\nCould you send a price for the second floor as well? We would like to do both at once.\n\nThanks',
    outbound: 'Hello,\n\nYes, that works. I will send a combined quote by Thursday.\n\nBest regards',
  },
  {
    subject: 'Site visit next week',
    inbound: 'Hi,\n\nTuesday at 10 suits us. Please ask for me at reception.\n\nRegards',
    outbound: 'Hi,\n\nTuesday at 10 is booked. Two of us will come, and we need about an hour.\n\nBest regards',
  },
  {
    subject: 'Questions about delivery',
    inbound: 'Hello,\n\nHow long does delivery take once we approve the design?\n\nThank you',
    outbound:
      'Hello,\n\nMost orders arrive within five weeks of approval. I can confirm once we agree the final list.\n\nBest regards',
  },
];

/** Integrations that run on their built-in simulator in the demo. */
export const DEMO_CONNECTIONS = [
  { key: 'gmail', label: 'Gmail', perUser: true },
  { key: 'google-ads-lead-forms', label: 'Google Ads lead forms', perUser: false },
  { key: 'google-ads-data-manager', label: 'Google Ads conversions', perUser: false },
  { key: 'meta-lead-ads', label: 'Meta lead ads', perUser: false },
  { key: 'whatsapp-business', label: 'WhatsApp Business', perUser: false },
  { key: 'telephony', label: 'Phone calls with Twilio', perUser: false },
];
