import { expect, test, type Page } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/** A customer's website: another address, no access to the CRM except the embed script. */
let server: Server;
let site: string;
let form: { id: string; publicKey: string };
const CRM = 'http://localhost:3100';

test.describe.configure({ mode: 'serial' });
test.beforeAll(async ({ browser }, info) => {
  server = createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url ?? '/', site);
    const attributes = pathname === '/contact' ? `data-pentacrm-form="${form.publicKey}"` : '';
    const wait = searchParams.has('ask') ? 'data-wait-for-consent' : '';
    response.setHeader('content-type', 'text/html');
    response.end(`<!doctype html><html lang="en"><title>Shop</title><h1>Shop</h1>
      <form id="own"><input type="hidden" name="gclid"><input type="hidden" name="utm_source" value="kept"></form>
      <a href="/about">About</a> <a href="/contact">Contact</a>
      <script src="${CRM}/embed.js" ${attributes} ${wait} defer></script></html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const page = await browser.newPage({ storageState: 'test-results/.auth/admin.json', baseURL: CRM });
  const headers = { 'x-pentacrm': '1' };
  const created = await page.request.post('/api/v1/forms', {
    headers,
    data: {
      name: `Shop ${info.project.name}`,
      fields: [
        { key: 'fullName', label: 'Your name', type: 'text', required: true },
        { key: 'email', label: 'Email', type: 'email', required: true },
        { key: 'phone', label: 'Phone', type: 'tel' },
      ],
      successMessage: 'We have it <b>now</b>',
      allowedOrigins: [site],
    },
  });
  expect(created.status()).toBe(201);
  form = await created.json();
  expect((await page.request.post(`/api/v1/forms/${form.id}/publish`, { headers })).status()).toBe(200);
  await page.close();
});
test.afterAll(() => server.close());

const cookies = async (page: Page) =>
  Object.fromEntries((await page.context().cookies(site)).map((c) => [c.name, c] as const));
/** The visitor has never been to the CRM. */
const visitor = { storageState: { cookies: [], origins: [] } };

test('a visitor from an ad becomes a lead that knows the ad', async ({ browser, page: admin }, info) => {
  const page = await (await browser.newContext(visitor)).newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${site}/?gclid=Click_${info.project.name}&utm_source=google&utm_medium=cpc&utm_campaign=Summer`);
  await expect(page.locator('#own [name=gclid]')).toHaveValue(`Click_${info.project.name}`);
  await expect(page.locator('#own [name=utm_source]')).toHaveValue('kept');
  const saved = (await cookies(page)).penta_gclid;
  expect(saved).toMatchObject({ value: `Click_${info.project.name}`, sameSite: 'Lax', path: '/' });
  const days = ((saved?.expires ?? 0) - Date.now() / 1000) / 86_400;
  expect(days).toBeGreaterThan(89);
  expect(days).toBeLessThanOrEqual(90);

  await page.getByRole('link', { name: 'About' }).click();
  await page.getByRole('link', { name: 'Contact' }).click();
  const email = `${info.project.name}@visitor.example`;
  await page.getByLabel('Your name').fill('Wanda Website');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Phone').fill('12');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Enter a phone number')).toBeVisible();
  await expect(page.getByLabel('Phone')).toBeFocused();
  await page.getByLabel('Phone').fill('');
  await page.getByRole('button', { name: 'Send' }).click();
  // Text from the CRM is never treated as HTML.
  await expect(page.getByText('We have it <b>now</b>')).toBeVisible();
  expect(errors).toEqual([]);

  const list = await (await admin.request.get(`/api/v1/leads?search=${email}`)).json();
  expect(list.total).toBe(1);
  const lead = await (await admin.request.get(`/api/v1/leads/${list.data[0].id}`)).json();
  expect(lead).toMatchObject({ fullName: 'Wanda Website', adPlatform: 'google_ads' });
  for (const touch of lead.touches)
    expect(touch).toMatchObject({
      gclid: `Click_${info.project.name}`,
      utmCampaign: 'Summer',
      landingPageUrl: `${site}/`,
    });
});

test('without consent nothing is stored on the visitor’s device', async ({ browser }) => {
  const page = await (await browser.newContext(visitor)).newPage();
  await page.goto(`${site}/?ask=1&gclid=Waiting`);
  await expect(page.locator('#own [name=gclid]')).toHaveValue('Waiting');
  expect(await cookies(page)).toEqual({});
  await page.evaluate(() =>
    (window as unknown as { PentaCRM: { consent: (c: object) => void } }).PentaCRM.consent({ storage: true }),
  );
  expect(Object.keys(await cookies(page)).sort()).toEqual(['penta_first', 'penta_gclid', 'penta_last']);
});

test('a lead that qualifies is reported by the worker, labelled Demo', async ({ page }, info) => {
  const headers = { 'x-pentacrm': '1' };
  const created = await page.request.post('/api/v1/leads', {
    headers,
    data: {
      fullName: `Qualified ${info.project.name}`,
      email: `q-${info.project.name}@example.org`,
      adUserDataConsent: 'GRANTED',
      attribution: { gclid: 'x' },
    },
  });
  const { id } = await created.json();
  const { leadStages } = await (await page.request.get('/api/v1/lookups')).json();
  const stage = leadStages.find((s: { category: string }) => s.category === 'QUALIFIED');
  await page.request.post(`/api/v1/leads/${id}/stage`, { headers, data: { stageId: stage.id } });
  await page.goto(`/leads/${id}`);
  await page.getByRole('tab', { name: 'Conversions' }).click();
  await expect(async () => {
    const { data } = await (await page.request.get(`/api/v1/conversions?leadId=${id}`)).json();
    expect(data).toMatchObject([{ milestone: 'QUALIFIED', status: 'SUBMITTED', isDemo: true }]);
  }).toPass({ timeout: 15_000 });
});
