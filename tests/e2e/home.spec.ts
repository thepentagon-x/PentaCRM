import { expect, test } from '@playwright/test';

test.describe('signed out', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('the home page leads to the login page', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const picture = page.getByRole('img', { name: /lead board/ });
    await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await page.getByRole('main').getByRole('link', { name: 'Log in' }).click();
    await expect(page).toHaveURL(/\/login$/);
  });

  test('a typed password can be shown and hidden again', async ({ page }) => {
    await page.goto('/login');
    const password = page.getByLabel('Password', { exact: true });
    await password.fill('not my password');
    await expect(password).toHaveAttribute('type', 'password');
    await page.getByRole('button', { name: 'Show password' }).click();
    await expect(password).toHaveAttribute('type', 'text');
    await expect(password).toHaveValue('not my password');
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/password.png` });
    await page.getByRole('button', { name: 'Hide password' }).click();
    await expect(password).toHaveAttribute('type', 'password');
    await expect(page).toHaveURL(/\/login$/);
  });
});

test('the home page takes someone who is signed in to the CRM', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('main').getByRole('link', { name: 'Open the CRM' }).click();
  await expect(page).toHaveURL(/\/dashboard/);
});

test('an unknown address says so and leads back', async ({ page }) => {
  const response = await page.goto('/no/such/page');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'This page isn’t here' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await page.getByRole('link', { name: 'Go to the dashboard' }).click();
  await expect(page).toHaveURL(/\/dashboard/);
});

test('the logo shows while the CRM starts, and a failure can be tried again', async ({ page }) => {
  let answer: 'wait' | 'fail' | 'work' = 'wait';
  let release = () => {};
  const waiting = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/v1/auth/me', async (route) => {
    if (answer === 'wait') await waiting;
    return answer === 'work'
      ? route.continue()
      : route.fulfill({ status: 400, json: { error: { message: 'No luck' } } });
  });
  await page.goto('/dashboard');
  await expect(page.getByText('Opening your workspace…')).toBeVisible();
  answer = 'fail';
  release();
  await expect(page.getByText('No luck')).toBeVisible();
  answer = 'work';
  await page.getByRole('button', { name: /try again/i }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
});
