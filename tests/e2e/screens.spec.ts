import { expect, test, type APIRequestContext } from '@playwright/test';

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
  '/settings/profile',
  '/settings/general',
  '/settings/users',
  '/settings/roles',
  '/settings/pipelines',
  '/settings/fields',
  '/settings/sources',
  '/settings/forms',
  '/settings/forms/:forms',
  '/settings/integrations',
  '/settings/integrations/google_ads',
  '/settings/conversions',
  '/settings/audit',
];

/** Screens whose endpoints arrive with a later phase. */
const PENDING = /^\/(dashboard|email|messages|reports|automations|settings\/(forms|integrations|conversions))/;

async function resolve(path: string, request: APIRequestContext) {
  const list = /:(.+)$/.exec(path)?.[1];
  if (!list) return path;
  const { data } = (await (await request.get(`/api/v1/${list}`)).json()) as { data: { id: string }[] };
  return path.replace(`:${list}`, data[0]?.id ?? 'missing');
}

for (const screen of SCREENS) {
  test(`opens ${screen}`, async ({ page, request }, info) => {
    test.fixme(PENDING.test(screen), 'its endpoints arrive with a later phase');
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(`script: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
    page.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`));
    await page.goto(await resolve(screen, request));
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
    if (process.env.SHOTS) {
      await page.screenshot({
        path: `${process.env.SHOTS}/${info.project.name}${screen.replace(/[^a-z]+/gi, '-')}.png`,
      });
    }
    expect(problems).toEqual([]);
    expect(overflow, 'sideways scrolling').toBeLessThanOrEqual(0);
  });
}
