import { expect, test, type APIRequestContext } from '@playwright/test';
import { E2E_PASSWORD, PRIYA } from './people';

/** Opens every screen and fails on a script error, a refused request or sideways scrolling. */
const SCREENS = [
  '/login',
  '/forgot-password',
  '/dashboard',
  '/leads',
  '/leads?layout=kanban',
  '/leads?layout=group',
  '/leads/:leads',
  '/leads/import',
  '/leads/duplicates',
  '/deals',
  '/deals?layout=kanban',
  '/deals/:deals',
  '/contacts',
  '/contacts/:contacts',
  '/organizations',
  '/organizations/:organizations',
  '/tasks?scope=team',
  '/email',
  '/email/:emails/threads',
  '/messages',
  '/reports',
  '/notifications',
  '/automations',
  '/automations/:automations',
  '/automations/new',
  '/guide',
  '/settings/profile',
  '/settings/appearance',
  '/settings/general',
  '/settings/users',
  '/settings/roles',
  '/settings/pipelines',
  '/settings/fields',
  '/settings/sources',
  '/settings/forms',
  '/settings/forms/:forms',
  '/settings/ai',
  '/settings/integrations',
  '/settings/integrations/google-ads-data-manager',
  '/settings/integrations/google-ads-lead-forms',
  '/settings/integrations/meta-lead-ads',
  '/settings/integrations/whatsapp-business',
  '/settings/integrations/telephony',
  '/settings/integrations/website-forms',
  '/settings/conversions',
  '/settings/audit',
];

async function resolve(path: string, request: APIRequestContext) {
  const list = /:(.+)$/.exec(path)?.[1];
  if (!list) return path;
  const { data } = (await (await request.get(`/api/v1/${list}`)).json()) as { data: { id: string }[] };
  return path.replace(`:${list}`, data[0]?.id ?? 'missing');
}

for (const screen of SCREENS) {
  test(`opens ${screen}`, async ({ page }, info) => {
    // The inbox is personal, and the admin's own is empty.
    if (screen.startsWith('/email/'))
      await page.request.post('/api/v1/auth/login', {
        headers: { 'x-pentacrm': '1' },
        data: { email: PRIYA, password: E2E_PASSWORD },
      });
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(`script: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
    page.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`));
    await page.goto(await resolve(screen, page.request));
    await expect(page.getByRole('heading').first()).toBeVisible();
    await expect(page.getByRole('status', { name: 'Loading' })).toHaveCount(0);
    await expect(page.getByText('This did not load')).toHaveCount(0);
    const overflow = await page.evaluate(() => {
      const main = document.querySelector('main');
      return Math.max(
        document.documentElement.scrollWidth - innerWidth,
        main ? main.scrollWidth - main.clientWidth : 0,
      );
    });
    const [title, intro] = [page.locator('header h1'), page.locator('header h1 ~ p')];
    if (await intro.count()) {
      const [above, below] = [await title.boundingBox(), await intro.boundingBox()];
      expect(below?.y, 'the explanation is under the title').toBeGreaterThan(
        (above?.y ?? 0) + (above?.height ?? 0) - 1,
      );
    }
    if (process.env.SHOTS) {
      await page.screenshot({
        path: `${process.env.SHOTS}/${info.project.name}${screen.replace(/[^a-z]+/gi, '-')}.png`,
      });
    }
    expect(problems).toEqual([]);
    expect(overflow, 'sideways scrolling').toBeLessThanOrEqual(0);
  });
}

test('the audit log shows failed logins and can be narrowed down', async ({ page }) => {
  // Failed on purpose, for an address that has no account.
  await page.request.post('/api/v1/auth/login', {
    headers: { 'x-pentacrm': '1' },
    data: { email: 'nobody@pentacrm.example.com', password: 'not-the-password' },
  });
  await page.goto('/settings/audit');
  await page.getByLabel('Kind').selectOption({ label: 'Logins and passwords' });
  const failed = page.getByRole('row', { name: /Login failed/ }).first();
  await expect(failed).toContainText('Not signed in');
  await expect(failed).toContainText('Unknown account');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/audit-logins.png` });
  await page.getByLabel('Kind').selectOption({ label: 'Tasks' });
  await expect(page.getByRole('row', { name: /Login/ })).toHaveCount(0);

  const headers = { 'x-pentacrm': '1' };
  const data = { fullName: 'Audit Values', dealValue: 1500, allowDuplicate: true };
  const lead = (await (await page.request.post('/api/v1/leads', { headers, data })).json()) as { id: string };
  await page.request.patch(`/api/v1/leads/${lead.id}`, {
    headers,
    data: { fullName: 'Audit Value', dealValue: 2500, expectedCloseDate: '2030-02-01' },
  });
  await page.getByLabel('Kind').selectOption({ label: 'Leads' });
  // Other tests change leads at the same time, so the newest line may be theirs.
  const edited = page.getByRole('row', { name: /Lead updated.*Deal value: 1,500 → 2,500/ }).first();
  await expect(edited).toBeVisible();
  await expect(edited).toContainText('Expected close date: empty → Feb 1, 2030');
  await expect(edited).toContainText('Full name');
  await expect(edited).not.toContainText('Audit Value');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/audit-values.png` });
});
