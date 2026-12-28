/**
 * Writes the sample data of the showcase (see docs/SHOWCASE.md) from the demo seed, in a throwaway test database.
 * Run from the project folder: pnpm exec tsx apps/api/tests/showcase-data.ts
 */
import { Prisma } from '@pentacrm/database';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { startApi } from './harness';

const out = path.join(import.meta.dirname, '../../web/showcase/data.json');
const api = await startApi({ WEB_ORIGIN: 'https://crm.example.com' });
const { db } = api;
try {
  // The visitor needs records of their own and every page, so one salesperson is made an admin.
  const admin = await db.role.findUniqueOrThrow({ where: { key: 'admin' } });
  const me = await db.user.update({ where: { id: await api.userId('priya') }, data: { roleId: admin.id } });
  const call = await api.as('priya');
  const get = async (url: string) => {
    const { status, body } = await call('GET', url);
    if (status !== 200) throw new Error(`${url} answered ${status}`);
    return body;
  };
  const list = async (url: string) => (await get(url)).data;
  const by = { orderBy: { createdAt: 'desc' } } as const;

  const users = await db.user.findMany({ include: { teams: true }, orderBy: { name: 'asc' } });
  const leads = await db.lead.findMany({
    include: { tags: true, touches: true, customValues: { include: { definition: true } } },
    orderBy: { number: 'asc' },
  });
  const custom = (rows: { value: unknown; definition: { key: string } }[]) =>
    Object.fromEntries(rows.map((r) => [r.definition.key, r.value]));

  const data = {
    capturedAt: new Date(),
    meId: me.id,
    settings: await get('/settings'),
    appearance: (await get('/auth/me')).appearance,
    users: users.map(({ passwordHash: _, appearance: _a, isDemo: _d, teams: _t, updatedAt: _u, ...u }) => u),
    roles: await list('/roles'),
    teams: await list('/teams'),
    leadStages: await list('/lead-stages'),
    dealStages: await list('/deal-stages'),
    sources: await list('/sources'),
    campaigns: await list('/campaigns?pageSize=100'),
    tags: (await get('/lookups')).tags,
    customFields: await list('/custom-fields'),
    organizations: await db.organization.findMany(by),
    contacts: await db.contact.findMany(by),
    leads: leads.map(({ tags, customValues, touches, ...l }) => ({
      ...l,
      tagIds: tags.map((t) => t.tagId),
      touches: touches.map(({ leadId: _, campaignId: _c, createdAt: _a, ...t }) => t),
      customFields: custom(customValues),
    })),
    deals: (await db.deal.findMany({ orderBy: { number: 'asc' } })).map((d) => ({ ...d, customFields: {} })),
    tasks: await db.task.findMany(by),
    notes: await db.note.findMany(by),
    comments: (await db.comment.findMany(by)).map((x) => ({ ...x, mentionIds: [] })),
    calls: await db.callLog.findMany({ orderBy: { startedAt: 'desc' } }),
    attachments: [],
    activities: await db.activity.findMany({ orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }] }),
    assignments: await db.leadAssignment.findMany(),
    duplicates: await db.duplicateMatch.findMany(by),
    views: await db.savedView.findMany(),
    notifications: await db.notification.findMany({ where: { userId: me.id }, ...by }),
    audit: [],
    threads: await db.emailThread.findMany({ orderBy: { lastMessageAt: 'desc' } }),
    emails: await db.emailMessage.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
    messages: await db.message.findMany({ orderBy: { sentAt: 'asc' } }),
    templates: await list('/messages/templates'),
    conversions: await db.conversionEvent.findMany({ include: { uploads: true }, ...by }),
    forms: await list('/forms'),
    automations: await list('/automations'),
    executions: [],
    connectors: await list('/connectors'),
    outsideForms: Object.fromEntries(
      await Promise.all(
        ['google-ads-lead-forms', 'meta-lead-ads'].map(async (key) => {
          const { status, body } = await call('GET', `/connectors/${key}/forms`);
          return [key, status === 200 ? body : { data: [], mapping: {} }];
        }),
      ),
    ),
    webhookEvents: [],
    schedules: [],
    imports: [],
  };
  /** Left out: what only the server uses, and what the seed marks on every row. */
  const DROP = new Set([
    'isDemo',
    'emailNormalized',
    'phoneNormalized',
    'remindedAt',
    'followUpRemindedAt',
    'overdueNotifiedAt',
    'dedupeKey',
    'connectionId',
  ]);
  const DAYS = new Set(['expectedCloseDate']);
  const json = JSON.stringify(
    data,
    function (this: Record<string, unknown>, key, value: unknown) {
      if (DROP.has(key)) return undefined;
      const raw = this[key];
      if (raw instanceof Date) return DAYS.has(key) ? raw.toISOString().slice(0, 10) : raw.toISOString();
      if (Prisma.Decimal.isDecimal(raw)) return raw.toNumber();
      return value;
    },
    1,
  );
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, `${json}\n`);
  process.stdout.write(`Wrote ${Math.round(json.length / 1024)} KB`);
} finally {
  await api.stop();
}
