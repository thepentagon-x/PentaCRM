import { expect, test, type Page } from '@playwright/test';
import { E2E_PASSWORD } from './people';

/** Each project changes its own person, so they do not disturb each other or the other tests. */
const logIn = (page: Page, name: string) =>
  page.request.post('/api/v1/auth/login', {
    headers: { 'x-pentacrm': '1' },
    data: { email: `${name}@pentacrm.example.com`, password: E2E_PASSWORD },
  });
const color = (page: Page, name: string) =>
  page.evaluate((n) => {
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.color = `var(${n})`;
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  }, name);

test('colors and dark mode are saved, and shown before anything loads', async ({ page }, info) => {
  await logIn(page, info.project.name === 'phone' ? 'lena' : 'marcus');
  await page.goto('/settings/appearance');
  const primary = page.getByRole('group', { name: 'Primary color' });
  const blue = await color(page, '--color-accent');
  const saved = () => page.waitForResponse((r) => r.request().method() === 'PATCH' && r.ok());

  await Promise.all([saved(), primary.getByRole('radio', { name: 'Green' }).click()]);
  const green = await color(page, '--color-accent');
  expect(green).not.toBe(blue);
  expect(await color(page, '--color-select'), 'the other colors stay').toBe(blue);

  await Promise.all([saved(), primary.getByRole('switch').click()]);
  expect(await color(page, '--color-accent')).toBe('rgb(0, 0, 0)');
  await Promise.all([saved(), primary.getByRole('switch').click()]);
  expect(await color(page, '--color-accent')).toBe(green);

  await Promise.all([saved(), page.getByRole('radio', { name: 'Dark' }).click()]);
  // The answer of the server itself is dark: nothing flashes white.
  expect(await (await page.request.get('/dashboard')).text()).toMatch(/<html[^>]+color-scheme:dark/);
  // Another device has no cookie, and gets the look from the account.
  await page.context().clearCookies({ name: 'pentacrm_look' });
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe('dark');
  if (process.env.SHOTS)
    for (const path of [
      '/dashboard',
      '/leads',
      '/leads?layout=kanban',
      '/settings/appearance',
      '/guide',
      '/settings/integrations',
      '/messages',
    ]) {
      await page.goto(path);
      await expect(page.getByRole('status', { name: 'Loading' })).toHaveCount(0);
      await page.waitForTimeout(500);
      await page.screenshot({
        path: `${process.env.SHOTS}/dark-${info.project.name}${path.replace(/[^a-z]+/gi, '-')}.png`,
      });
    }
});

test('one search finds settings, actions and help', async ({ page }) => {
  await page.goto('/dashboard');
  const find = async (text: string, option: RegExp) => {
    await expect(async () => {
      await page.keyboard.press('Control+k');
      await expect(page.getByRole('combobox')).toBeVisible({ timeout: 1000 });
    }).toPass();
    await page.getByRole('combobox').fill(text);
    await page.getByRole('option', { name: option }).first().click();
  };
  await find('currency', /^Currency/);
  await expect(page).toHaveURL(/settings\/general/);
  await find('new lead', /^New lead/);
  await expect(page.getByRole('dialog', { name: 'New lead' })).toBeVisible();
  await expect(page).toHaveURL(/leads$/);
  await page.keyboard.press('Escape');
  await find('24 hours template', /^Why it asks for a template/);
  await expect(page.getByRole('heading', { name: 'Why it asks for a template' })).toBeInViewport();
});

test('the guide has its own search, and pages link to their part of it', async ({ page }) => {
  await page.goto('/reports');
  await page.getByRole('link', { name: 'Guide: reports' }).click();
  await expect(page.getByRole('heading', { name: 'Reports', exact: true })).toBeInViewport();
  await page.getByLabel('Search the guide').fill('drag');
  await expect(page.getByRole('heading', { name: 'Move a lead to another stage' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Download a report' })).toHaveCount(0);
  await page.getByLabel('Search the guide').fill('zzzz');
  await page.getByRole('button', { name: 'Show the whole guide' }).click();
  await expect(page.getByRole('heading', { name: 'Download a report' })).toBeVisible();
});

test('a question mark explains a figure, with a mouse and with a finger', async ({ page }, info) => {
  await page.goto('/dashboard');
  // The daily plan above the figures moves them when it arrives. Slow when four browsers start on a new server at once.
  await expect(page.getByText('Nothing is urgent today.')).toBeVisible({ timeout: 20_000 });
  const hint = page.getByRole('button', { name: 'About Won revenue' });
  await (info.project.name === 'phone' ? hint.tap() : hint.hover());
  await expect(page.getByRole('tooltip')).toContainText('Nothing is counted twice');
});

test('the menu shrinks to icons, stays so, and keeps its names for screen readers', async ({ page }, info) => {
  const menu = page.getByRole('complementary');
  const leads = menu.getByRole('link', { name: 'Leads', exact: true });
  const button = page.getByRole('button', { name: 'Wide menu' });
  const width = async () => Math.round((await menu.boundingBox())?.width ?? 0);
  await page.goto('/leads');
  await expect(page.getByRole('heading', { name: 'Leads', exact: true })).toBeVisible();
  if (info.project.name === 'phone') {
    // Chosen on a wide window. The menu of a phone opens over the page, so it has room for the names.
    await expect(button).toBeHidden();
    await page.evaluate(() => localStorage.setItem('pentacrm-slim-menu', '1'));
    await page.reload();
    await page.getByRole('button', { name: 'Open navigation' }).click();
    await expect.poll(width).toBe(240);
    return;
  }
  await expect.poll(width).toBe(240);
  await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(width).toBe(57);
  await page.reload();
  await expect.poll(width).toBe(57);
  await leads.hover();
  await expect(page.getByRole('tooltip')).toContainText('Leads');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/slim-menu.png` });
  const box = await menu.getByRole('navigation').evaluate((e) => [e.scrollWidth, e.clientWidth]);
  expect(box[0], 'nothing sticks out').toBe(box[1]);
  await menu.getByRole('link', { name: 'Deals', exact: true }).click();
  await expect(page).toHaveURL(/deals/);
  await button.click();
  await expect.poll(width).toBe(240);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/full-menu.png` });
});
