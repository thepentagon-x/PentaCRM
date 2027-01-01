import { runImport, readTable, sendReminders } from '@pentacrm/application';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { startApi, type Api, type Client } from './harness';

let api: Api;
let admin: Client;
let manager: Client;
let priya: Client;
let tom: Client;
beforeAll(async () => {
  api = await startApi();
  [admin, manager, priya, tom] = await Promise.all([
    api.as('admin'),
    api.as('manager'),
    api.as('priya'),
    api.as('tom'),
  ]);
});
afterAll(() => api.stop());
const days = (n: number) => new Date(Date.now() + n * 86_400_000);
const day = (d: Date) => d.toISOString().slice(0, 10);
const YEAR = `range=custom&from=${day(days(-300))}&to=${day(days(1))}`;

test('dashboard numbers match the records', async () => {
  const from = new Date(`${day(days(-300))}T00:00:00Z`);
  const { body: d } = await admin('GET', `/dashboard?${YEAR}`);
  const leads = await api.db.lead.findMany({ where: { archivedAt: null }, include: { stage: true, deals: true } });
  const deals = await api.db.deal.findMany({ where: { archivedAt: null }, include: { stage: true } });
  const since = (at: Date | null) => at !== null && at >= from;
  expect(d.totals.totalLeads).toBe(leads.length);
  expect(d.totals.newLeads).toBe(leads.filter((l) => since(l.enquiredAt)).length);
  expect(d.totals.qualified).toBe(leads.filter((l) => since(l.qualifiedAt)).length);
  expect(d.totals.won).toBe(leads.filter((l) => since(l.wonAt) && l.stage.category === 'WON').length);
  // A lead with deals counts through its deals, never twice.
  const revenue =
    leads
      .filter((l) => l.stage.category === 'WON' && since(l.wonAt) && l.deals.length === 0)
      .reduce((sum, l) => sum + (l.dealValue?.toNumber() ?? 0), 0) +
    deals
      .filter((x) => x.stage.category === 'WON' && since(x.closedAt))
      .reduce((sum, x) => sum + (x.value?.toNumber() ?? 0), 0);
  expect(d.totals.wonRevenue).toBeCloseTo(revenue, 2);
  expect(d.totals.pipelineValue).toBeCloseTo(
    deals
      .filter((x) => !['WON', 'LOST'].includes(x.stage.category))
      .reduce((sum, x) => sum + (x.value?.toNumber() ?? 0), 0),
    2,
  );
  const sum = (rows: Record<string, number>[], key: string) => rows.reduce((n, r) => n + (r[key] ?? 0), 0);
  expect(sum(d.trend, 'leads')).toBe(d.totals.newLeads);
  expect(sum(d.sources, 'leads')).toBeLessThanOrEqual(d.totals.newLeads);
  expect(sum(d.team, 'revenue')).toBeCloseTo(revenue, 2);
  expect(d.totals.wonRate).toBeLessThanOrEqual(1);
});

test('every period and report answers, and changes with the period', async () => {
  for (const range of ['today', 'yesterday', 'this_week', 'this_month', 'previous_month', 'this_quarter'])
    expect((await admin('GET', `/dashboard?range=${range}`)).status, range).toBe(200);
  for (const key of ['sources', 'campaigns', 'stages', 'team', 'assignments', 'lost', 'conversions']) {
    const { status, body } = await admin('GET', `/reports/${key}?${YEAR}`);
    expect(status, key).toBe(200);
    expect(body.rows.length, key).toBeGreaterThan(0);
  }
  const old = await admin('GET', '/dashboard?range=custom&from=2001-01-01&to=2001-01-31');
  expect(old.body.totals.newLeads).toBe(0);
  expect((await admin('GET', '/dashboard?range=custom')).status).toBe(400);
});

test('sales see only their own numbers, whatever they ask for', async () => {
  const tomId = await api.userId('tom');
  const mine = await api.db.lead.count({ where: { archivedAt: null, ownerId: await api.userId('priya') } });
  const { body } = await priya('GET', `/dashboard?${YEAR}&ownerId=${tomId}`);
  expect(body.totals.totalLeads).toBe(mine);
  expect(body.team).toEqual([]);
  for (const key of ['team', 'assignments', 'conversions'])
    expect((await priya('GET', `/reports/${key}`)).status, key).toBe(403);
  const all = (await manager('GET', `/dashboard?${YEAR}&ownerId=${tomId}`)).body.totals.totalLeads;
  expect(all).toBe(await api.db.lead.count({ where: { archivedAt: null, ownerId: tomId } }));
});

test('exports hold exactly the visible rows, and cannot run formulas', async () => {
  await priya('POST', '/leads', {
    fullName: '=HYPERLINK("http://evil.example")',
    phone: '+1 212 555 0123',
    company: 'Comma, "Quote"',
  });
  const { res, status } = await priya('GET', '/leads/export?format=csv');
  expect(status).toBe(200);
  expect(res.headers['content-disposition']).toMatch(/^attachment; filename="leads-.*\.csv"/);
  expect(res.body).toContain(`"'=HYPERLINK(""http://evil.example"")"`);
  expect(res.body).toContain(',+1 212 555 0123,');
  const table = await readTable(Buffer.from(res.rawPayload), 'leads.csv');
  const mine = await api.db.lead.count({ where: { archivedAt: null, ownerId: await api.userId('priya') } });
  expect(table.rows).toHaveLength(mine);
  const owner = table.columns.indexOf('Assigned to');
  expect(new Set(table.rows.map((r) => r[owner]))).toEqual(new Set(['Priya Nair']));

  const excel = await admin('GET', '/leads/export?format=xlsx');
  const sheet = await readTable(Buffer.from(excel.res.rawPayload), 'leads.xlsx');
  expect(sheet.rows).toHaveLength(await api.db.lead.count({ where: { archivedAt: null } }));
  expect((await admin('GET', '/deals/export')).res.body.split('\r\n').length).toBeGreaterThan(5);
  expect((await admin('GET', `/reports/sources/export?${YEAR}`)).res.body).toContain('Won revenue (USD)');
  expect(await api.db.auditLog.count({ where: { action: 'lead.exported' } })).toBe(2);
});

const upload = (client: Client, name: string, data: string | ArrayBuffer) => {
  const form = new FormData();
  form.append('file', new Blob([data]), name);
  return client('POST', '/imports/preview', form);
};
const start = async (file: { attachmentKey: string; fileName: string }, mapping: object, duplicateMode: string) => {
  const { status, body } = await manager('POST', '/imports', { ...file, mapping, duplicateMode });
  expect(status, JSON.stringify(body)).toBe(202);
  await runImport(api.deps, body.id);
  return (await manager('GET', `/imports/${body.id}`)).body;
};

test('a CSV file is previewed, matched and imported, with clear errors for bad rows', async () => {
  const csv = [
    'Name,E-mail,Phone Number,Status,Assigned to,Amount,Follow-up date,Site size (sq ft),GCLID',
    'Ida Import,ida@example.org,(212) 555-0166,Contacted,tom@pentacrm.example.com,"$1,250.50",2027-01-05,900,abc-1',
    'Bad Stage,bad@example.org,,Nowhere,,,,,',
    'Bad Date,date@example.org,,,,,12/05/2026,,',
    'Bad Field,field@example.org,,,,,,many,',
    ',noname@example.org,,,,,,,',
    'Ida Again,IDA@example.org,,,,,,,',
  ].join('\n');
  const { body: preview } = await upload(manager, 'people.csv', csv);
  expect(preview.totalRows).toBe(6);
  expect(preview.suggestedMapping).toMatchObject({
    Name: 'fullName',
    'Phone Number': 'phone',
    Status: 'stageId',
    Amount: 'dealValue',
    'Site size (sq ft)': 'cf_site_size',
  });
  const job = await start(preview, { ...preview.suggestedMapping, 'E-mail': 'email' }, 'skip');
  expect(job).toMatchObject({ status: 'COMPLETED', createdRows: 1, skippedRows: 1, failedRows: 4 });
  expect(job.errors.map((e: { row: number }) => e.row)).toEqual([3, 4, 5, 6]);
  expect(JSON.stringify(job.errors)).not.toContain('example.org');
  const lead = await api.db.lead.findFirstOrThrow({
    where: { emailNormalized: 'ida@example.org' },
    include: { owner: true, stage: true, touches: true, customValues: true, source: true },
  });
  expect(lead).toMatchObject({ phoneNormalized: '+12125550166', owner: { name: 'Tom Becker' } });
  expect([lead.dealValue?.toNumber(), lead.stage.name, lead.source?.key]).toEqual([1250.5, 'Contacted', 'import']);
  expect(lead.touches[0]?.gclid).toBe('abc-1');
  expect(lead.customValues[0]?.value).toBe(900);

  // Running the same job again, as after a restart, adds nothing.
  await api.db.importJob.update({ where: { id: job.id }, data: { status: 'RUNNING' } });
  await runImport(api.deps, job.id).catch(() => undefined);
  expect(await api.db.lead.count({ where: { emailNormalized: 'ida@example.org' } })).toBe(1);
});

test('duplicates in a file can fill blanks or be added for review', async () => {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Leads');
  sheet.addRows([
    ['Full name', 'Email', 'Company', 'Expected close'],
    ['Someone Else', 'ida@example.org', 'Ida Ltd', new Date('2027-02-03T00:00:00Z')],
  ]);
  const file = (await book.xlsx.writeBuffer()) as ArrayBuffer;
  const run = async (mode: string) => {
    const { body } = await upload(manager, 'more.xlsx', file);
    return start(body, body.suggestedMapping, mode);
  };
  expect(await run('update')).toMatchObject({ updatedRows: 1, createdRows: 0 });
  const lead = await api.db.lead.findFirstOrThrow({ where: { emailNormalized: 'ida@example.org' } });
  expect([lead.fullName, lead.company, lead.expectedCloseDate?.toISOString().slice(0, 10)]).toEqual([
    'Ida Import',
    'Ida Ltd',
    '2027-02-03',
  ]);
  const before = await api.db.duplicateMatch.count({ where: { status: 'PENDING' } });
  expect(await run('create')).toMatchObject({ createdRows: 1 });
  expect(await api.db.duplicateMatch.count({ where: { status: 'PENDING' } })).toBe(before + 1);
});

test('imports need permission, a real file and their own upload', async () => {
  expect((await upload(priya, 'a.csv', 'Name\nX')).status).toBe(403);
  expect((await upload(manager, 'a.exe', 'Name\nX')).status).toBe(400);
  expect((await upload(manager, 'a.xlsx', 'not a workbook')).status).toBe(400);
  expect((await upload(manager, 'a.csv', 'Name')).status).toBe(400);
  const stolen = { attachmentKey: 'a'.repeat(48), fileName: 'x.csv', mapping: { Name: 'fullName' } };
  expect((await manager('POST', '/imports', stolen)).status).toBe(400);
  const job = await api.db.importJob.findFirstOrThrow();
  expect((await admin('GET', `/imports/${job.id}`)).status).toBe(404);
});

test('email belongs to its mailbox, and to those who can open its lead', async () => {
  const threads = (await priya('GET', '/emails/threads')).body.data as { id: string; lead: { id: string } | null }[];
  const linked = threads.find((t) => t.lead);
  if (!linked?.lead) throw new Error('The demo data has no email linked to a lead of Priya');
  const url = `/emails/threads/${linked.id}`;
  expect((await priya('GET', url)).body.messages.length).toBeGreaterThan(0);
  expect((await tom('GET', url)).status).toBe(404);
  expect((await tom('GET', `/emails/threads?leadId=${linked.lead.id}`)).status).toBe(404);
  expect((await manager('GET', url)).status).toBe(200);
  // A manager reading it does not mark it as read for its owner.
  await priya('PATCH', url, { isRead: false });
  await manager('PATCH', url, { isRead: true });
  expect((await priya('GET', url)).body.isRead).toBe(false);
});

test('drafts are private, editable and cannot be sent without a mailbox', async () => {
  const lead = await api.db.lead.findFirstOrThrow({ where: { ownerId: await api.userId('priya'), archivedAt: null } });
  const draft = { leadId: lead.id, to: ['a@example.org'], subject: 'Hello', body: 'Not ready <b>yet</b>', send: false };
  const { body, status } = await priya('POST', '/emails', draft);
  expect(status).toBe(202);
  expect((await manager('GET', `/emails/threads/${body.threadId}`)).status).toBe(404);
  const [message] = (await priya('GET', `/emails/threads/${body.threadId}`)).body.messages;
  expect(message.bodyHtml).toContain('&lt;b&gt;');
  await api.db.connectorConnection.deleteMany();
  const send = await priya('POST', '/emails', { ...draft, draftId: message.id, send: true });
  expect(send.status).toBe(400);
  expect(send.body.error.message).toMatch(/Connect your mailbox/);
  expect((await tom('DELETE', `/emails/${message.id}`)).status).toBe(404);
  expect((await priya('DELETE', `/emails/${message.id}`)).status).toBe(204);
  expect((await priya('GET', `/emails/threads/${body.threadId}`)).status).toBe(404);
});

test('messages follow the lead, and sending says when WhatsApp is not set up', async () => {
  const { body } = await admin('GET', '/messages/conversations');
  const leadId = body.data[0]?.lead.id ?? (await api.db.lead.findFirstOrThrow()).id;
  expect((await admin('GET', `/messages?leadId=${leadId}`)).status).toBe(200);
  await api.db.connectorConnection.deleteMany();
  const refused = await admin('POST', '/messages', { leadId, body: 'Hi' });
  expect([refused.status, refused.body.error.message]).toEqual([409, expect.stringMatching(/not connected/)]);
});

test('reminders are sent once, to the right person', async () => {
  await sendReminders(api.deps);
  await priya('POST', '/tasks', { title: 'Soon', dueAt: new Date(Date.now() + 600_000).toISOString() });
  await priya('POST', '/tasks', { title: 'Late', dueAt: new Date(Date.now() - 600_000).toISOString() });
  await Promise.all([sendReminders(api.deps), sendReminders(api.deps)]);
  const sent = await api.db.notification.findMany({
    where: { title: { in: ['Task due soon: Soon', 'Task overdue: Late'] } },
  });
  const id = await api.userId('priya');
  expect(sent.map((n) => n.userId)).toEqual([id, id]);
  expect(await sendReminders(api.deps)).toBe(0);

  // Nobody has to follow up a lead that turned out not to be one.
  const stage = await api.db.leadStage.findFirstOrThrow({ where: { category: 'NOT_QUALIFIED' } });
  await api.db.lead.create({ data: { fullName: 'Spam', stageId: stage.id, ownerId: id, followUpAt: days(-1) } });
  expect(await sendReminders(api.deps)).toBe(0);
});

test('managers and admins hear once about a new lead that nobody has', async () => {
  const ids = {
    admin: await api.userId('admin'),
    manager: await api.userId('manager'),
    priya: await api.userId('priya'),
  };
  const { id: stageId } = await api.db.leadStage.findFirstOrThrow({ where: { isDefault: true } });
  const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);
  const lead = (fullName: string, data: object) =>
    api.db.lead.create({ data: { fullName, stageId, createdAt: minutesAgo(5), ...data } });
  const arrived = await lead('Nobody Has Me', {});
  await lead('Has Someone', { ownerId: ids.priya });
  await lead('Added By Hand', { createdById: ids.manager });
  await lead('Only Just Arrived', { createdAt: new Date() });
  await lead('Two Days Old', { createdAt: minutesAgo(2 * 1440) });
  await lead('In The Archive', { archivedAt: new Date() });

  await Promise.all([sendReminders(api.deps), sendReminders(api.deps)]);
  const told = () =>
    api.db.notification.findMany({ where: { type: 'lead.unassigned', createdAt: { gte: minutesAgo(1) } } });
  const about = (await told()).filter((n) =>
    /Nobody Has Me|Has Someone|Added By Hand|Only Just Arrived|Two Days Old|In The Archive/.test(n.title),
  );
  expect(about.map((n) => n.userId).sort()).toEqual([ids.admin, ids.manager].sort());
  expect(about[0]).toMatchObject({
    title: 'New lead, nobody assigned: Nobody Has Me',
    link: `/leads/${arrived.id}`,
  });
  // Not again, also after someone had it for a while.
  const count = (await told()).length;
  await api.db.lead.update({ where: { id: arrived.id }, data: { ownerId: ids.priya } });
  await sendReminders(api.deps);
  await api.db.lead.update({ where: { id: arrived.id }, data: { ownerId: null } });
  expect(await sendReminders(api.deps)).toBe(0);
  expect(await told()).toHaveLength(count);

  // A manager who may no longer see every lead is not told its name.
  const role = await api.db.role.findFirstOrThrow({ where: { key: 'manager' } });
  const permissions = role.permissions.filter((p) => p !== 'records.read_all');
  await api.db.role.update({ where: { id: role.id }, data: { permissions } });
  try {
    await lead('Not For Managers', {});
    await sendReminders(api.deps);
    const hidden = (await told()).filter((n) => n.title.endsWith('Not For Managers'));
    expect(hidden.map((n) => n.userId)).toEqual([ids.admin]);
  } finally {
    await api.db.role.update({ where: { id: role.id }, data: { permissions: role.permissions } });
  }
});

test('a thread does not reveal a lead that moved to a colleague, nor a draft attachment', async () => {
  const [priyaId, tomId] = await Promise.all([api.userId('priya'), api.userId('tom')]);
  const lead = await api.db.lead.findFirstOrThrow({ where: { ownerId: priyaId, archivedAt: null } });
  await api.db.lead.update({ where: { id: lead.id }, data: { fullName: 'Zelda Moved' } });
  const file = new FormData();
  file.append('file', new Blob(['secret plan']), 'plan.txt');
  const attachment = (await priya('POST', '/attachments', file)).body;
  const { body } = await priya('POST', '/emails', {
    leadId: lead.id,
    to: ['z@example.org'],
    subject: 'Moved lead',
    body: 'x',
    send: false,
    attachmentIds: [attachment.id],
  });
  const url = `/emails/threads/${body.threadId}`;
  expect((await priya('GET', url)).body.lead.name).toBe('Zelda Moved');
  expect((await priya('GET', `/attachments/${attachment.id}/download`)).status).toBe(200);
  // The manager can open the lead, but the draft and its file are still Priya's.
  expect((await manager('GET', `/attachments/${attachment.id}/download`)).status).toBe(404);
  await api.db.lead.update({ where: { id: lead.id }, data: { ownerId: tomId } });
  expect((await priya('GET', url)).body.lead).toBeNull();
  expect((await priya('GET', '/emails/threads?folder=drafts&search=Zelda')).body.data).toEqual([]);
});
