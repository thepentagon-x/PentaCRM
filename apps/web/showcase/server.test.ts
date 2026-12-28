import * as c from '@pentacrm/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { parseCsv } from './files';
import { answer, download, failure } from './server';
import { startOver } from './store';

const get = <T>(path: string, query: Record<string, string> = {}) =>
  answer('GET', path, query, undefined) as Promise<T>;
const send = <T>(method: string, path: string, body?: unknown) => answer(method, path, {}, body) as Promise<T>;
const refusal = (request: Promise<unknown>) => request.then(() => null, failure);
const lead = async (fullName: string, more: object = {}) => send<c.Lead>('POST', '/leads', { fullName, ...more });
const stage = async (name: string) => {
  const { data } = await get<{ data: c.LeadStage[] }>('/lead-stages');
  const found = data.find((s) => s.name === name);
  if (!found) throw new Error(`No stage ${name}: ${data.map((s) => s.name).join(', ')}`);
  return found;
};
beforeEach(startOver);

describe('answers', () => {
  const first = async (path: string) => (await get<{ data: { id: string }[] }>(path)).data[0]?.id ?? '';
  const LISTS: [string, z.ZodType, Record<string, string>?][] = [
    ['/auth/me', c.me],
    ['/leads', c.paged(c.leadListItem)],
    ['/leads/board', c.leadBoard],
    ['/duplicates', c.paged(c.duplicateMatch)],
    ['/deals', c.paged(c.dealListItem)],
    ['/deals/board', c.dealBoard],
    ['/contacts', c.paged(c.contactListItem)],
    ['/organizations', c.paged(c.organizationListItem)],
    ['/tasks', c.paged(c.task), { scope: 'team' }],
    ['/activities', c.paged(c.activity)],
    ['/lookups', c.lookups],
    ['/search', c.listOf(c.searchResult), { q: 'an' }],
    ['/views', c.listOf(c.savedView)],
    ['/notifications', c.paged(c.notification)],
    ['/dashboard', c.dashboard],
    ['/report-schedules', c.listOf(c.reportSchedule)],
    ['/emails/threads', c.paged(c.threadListItem)],
    ['/messages/conversations', c.listOf(c.conversation)],
    ['/messages/templates', c.listOf(c.messageTemplate)],
    ['/users', c.listOf(c.user)],
    ['/teams', c.listOf(c.team)],
    ['/roles', c.listOf(c.role)],
    ['/settings', c.workspaceSettings],
    ['/lead-stages', c.listOf(c.leadStage)],
    ['/deal-stages', c.listOf(c.dealStage)],
    ['/custom-fields', c.listOf(c.customField)],
    ['/sources', c.listOf(c.source)],
    ['/campaigns', c.paged(c.campaign)],
    ['/audit', c.paged(c.auditEntry)],
    ['/forms', c.listOf(c.leadForm)],
    ['/conversions', c.paged(c.conversion)],
    ['/automations', c.listOf(c.automation)],
    ['/connectors', c.listOf(c.connector)],
    ['/connectors/meta-lead-ads/forms', c.outsideForms],
    ...Object.keys(c.REPORTS).map((key): [string, z.ZodType] => [`/reports/${key}`, c.report]),
  ];
  it.each(LISTS)('%s has the shape the pages expect', async (path, shape, query) => {
    shape.parse(await get(path, query));
  });
  it('gives single records the shape the pages expect', async () => {
    c.lead.parse(await get(`/leads/${await first('/leads')}`));
    c.deal.parse(await get(`/deals/${await first('/deals')}`));
    c.contact.parse(await get(`/contacts/${await first('/contacts')}`));
    c.organization.parse(await get(`/organizations/${await first('/organizations')}`));
    c.thread.parse(await get(`/emails/threads/${await first('/emails/threads')}`));
    c.conversion.parse(await get(`/conversions/${await first('/conversions')}`));
    c.leadForm.parse(await get(`/forms/${await first('/forms')}`));
    c.automation.parse(await get(`/automations/${await first('/automations')}`));
  });
});

describe('changes', () => {
  it('counts a new lead everywhere', async () => {
    const before = await get<c.Dashboard>('/dashboard', { range: 'today' });
    const made = c.lead.parse(await lead('Nora Quill', { company: 'Quill Ltd', dealValue: 900, tags: ['new tag'] }));
    const after = await get<c.Dashboard>('/dashboard', { range: 'today' });
    expect(after.totals.newLeads).toBe(before.totals.newLeads + 1);
    expect(after.totals.totalLeads).toBe(before.totals.totalLeads + 1);
    const found = await get<{ data: c.SearchResult[] }>('/search', { q: 'nora qu' });
    expect(found.data.map((r) => r.id)).toContain(made.id);
    expect((await get<c.Paged<c.AuditEntry>>('/audit')).data.some((a) => a.entityId === made.id)).toBe(true);
  });
  it('runs automations, like the one for leads nobody is assigned to', async () => {
    const made = await lead('Omar Field');
    const now = await get<c.Lead>(`/leads/${made.id}`);
    expect(now.owner).not.toBeNull();
    expect(now.openTasks).toBe(1);
  });
  it('refuses a second lead with the same email, unless asked', async () => {
    await lead('Nora Quill', { email: 'nora@example.com' });
    expect(await refusal(lead('Nora Q', { email: 'NORA@example.com ' }))).toMatchObject({
      status: 409,
      code: 'DUPLICATE',
    });
    await lead('Nora Q', { email: 'nora@example.com', allowDuplicate: true });
  });
  it('keeps the rules of stages and records what a won lead brings', async () => {
    const made = await lead('Nora Quill', { dealValue: 500 });
    const lost = await stage('Closed Lost');
    expect(await refusal(send('POST', `/leads/${made.id}/stage`, { stageId: lost.id }))).toMatchObject({
      status: 400,
      details: { missingFields: ['lostReason'] },
    });
    const before = await get<c.Dashboard>('/dashboard', { range: 'today' });
    await send('POST', `/leads/${made.id}/stage`, { stageId: (await stage('Closed Won')).id });
    const after = await get<c.Dashboard>('/dashboard', { range: 'today' });
    expect(after.totals.wonRevenue - before.totals.wonRevenue).toBe(500);
  });
  it('never invents consent for a conversion', async () => {
    const made = await lead('Nora Quill', { email: 'nora@example.com', dealValue: 500 });
    await send('POST', `/leads/${made.id}/stage`, { stageId: (await stage('Closed Won')).id });
    const { data } = await get<c.Paged<c.Conversion>>('/conversions', { leadId: made.id });
    expect(data).toMatchObject([{ status: 'REQUIRES_ATTENTION', isDemo: true }]);
  });
  it('refuses to overwrite a newer change, and changes nothing when it fails', async () => {
    const made = await lead('Nora Quill');
    await send('PATCH', `/leads/${made.id}`, { company: 'A' });
    const late = refusal(send('PATCH', `/leads/${made.id}`, { company: 'B', version: made.version }));
    expect(await late).toMatchObject({ status: 409 });
    expect((await get<c.Lead>(`/leads/${made.id}`)).company).toBe('A');
  });
  it('makes a deal from a lead with its contact and organization', async () => {
    const made = await lead('Nora Quill', { company: 'Quill Ltd', email: 'nora@example.com' });
    const deal = c.deal.parse(await send('POST', `/leads/${made.id}/convert`, { dealName: 'Quill fit-out' }));
    expect(deal).toMatchObject({ contact: { name: 'Nora Quill' }, organization: { name: 'Quill Ltd' } });
    await send('DELETE', `/leads/${made.id}`);
    expect((await get<c.Deal>(`/deals/${deal.id}`)).lead).toBeNull();
    expect(await refusal(get(`/leads/${made.id}`))).toMatchObject({ status: 404 });
  });
  it('explains a form that is not filled in, as the API does', async () => {
    expect(await refusal(lead(''))).toMatchObject({ status: 400, details: { fields: { fullName: 'Enter a name' } } });
  });
  it('keeps no keys of real accounts', async () => {
    const typed = { config: {}, secrets: { clientSecret: 'a-real-secret' } };
    expect(await refusal(send('PUT', '/connectors/gmail/config', typed))).toMatchObject({ status: 409 });
    expect(JSON.stringify(await get('/connectors/gmail'))).not.toContain('a-real-secret');
  });
  it('says so when something is not part of it', async () => {
    expect(await refusal(get('/no-such-thing'))).toMatchObject({ status: 404 });
    expect(await refusal(send('POST', '/auth/login', {}))).toMatchObject({ status: 409 });
  });
});

describe('files', () => {
  it('reads quoted cells, empty cells and every line ending', () => {
    expect(parseCsv('\uFEFFa,b\r\n"x, ""y""\nz",\n,2\r\n\r\n')).toEqual([
      ['a', 'b'],
      ['x, "y"\nz', ''],
      ['', '2'],
    ]);
    expect(parseCsv('a,b\n1,')).toEqual([
      ['a', 'b'],
      ['1', ''],
    ]);
    expect(() => parseCsv('a\n"open')).toThrow('could not be read');
  });
  it('imports a file and exports it again, with formulas made harmless', async () => {
    const form = new FormData();
    form.set('file', new File(['Name,Email,Company\n=1+1,ann@example.com,Ann Co\nBo,not an email,\n'], 'people.csv'));
    const preview = c.importPreview.parse(await send('POST', '/imports/preview', form));
    const { attachmentKey, fileName, suggestedMapping: mapping } = preview;
    const job = c.importJob.parse(await send('POST', '/imports', { attachmentKey, fileName, mapping }));
    expect(job).toMatchObject({ createdRows: 1, failedRows: 1, errors: [{ row: 3 }] });
    const file = download(new URL('https://x.example/api/v1/leads/export?format=csv&search=ann%40example.com'));
    expect(await file.blob.text()).toContain(",'=1+1,ann@example.com,");
  });
  it('stores a small file and gives it back unchanged', async () => {
    const made = await lead('Nora Quill');
    const form = new FormData();
    form.set('leadId', made.id);
    form.set('file', new File([new Uint8Array([0, 200, 255])], 'plan.html', { type: 'text/html' }));
    const saved = c.attachment.parse(await send('POST', '/attachments', form));
    const { blob, name } = download(new URL(`https://x.example/api/v1/attachments/${saved.id}/download`));
    expect([name, blob.type, ...new Uint8Array(await blob.arrayBuffer())]).toEqual([
      'plan.html',
      'application/octet-stream',
      0,
      200,
      255,
    ]);
  });
});
