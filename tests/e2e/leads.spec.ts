import { expect, test } from '@playwright/test';
import { E2E_PASSWORD, PRIYA } from './people';

test.describe.configure({ mode: 'default' });

test('a lead can be created, moved by drag and drop, and is still there after a reload', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'dragging with a mouse');
  const name = `Board Person ${Date.now()}`;
  await page.goto('/leads');
  await page.getByRole('button', { name: 'New lead' }).click();
  await page.getByLabel('Full name').fill(name);
  await page.getByLabel('Email').fill(`${Date.now()}@example.org`);
  await page.getByRole('button', { name: 'Add lead' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();

  await page.goto('/leads?layout=kanban');
  const card = page.getByText(name);
  const target = page.getByRole('heading', { name: /^Contacted/ });
  await expect(card).toBeVisible();
  const [from, to] = [await card.boundingBox(), await target.boundingBox()];
  if (!from || !to) throw new Error('The board is not visible');
  await page.mouse.move(from.x + 20, from.y + 8);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 30, { steps: 5 });
  await page.mouse.move(to.x + 40, to.y + 70, { steps: 15 });
  const saved = page.waitForResponse((r) => r.url().endsWith('/stage') && r.ok());
  await page.mouse.up();
  await saved;
  await page.reload();
  const column = page.getByRole('region', { name: /^Contacted/ });
  await expect(column.getByText(name)).toBeVisible();
});

test('a sales executive sees their own work and no admin settings', async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto('/login?next=/leads');
  await page.getByLabel('Email').fill(PRIYA);
  await page.getByLabel('Password', { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page).toHaveURL(/\/leads/);
  await expect(page.getByRole('heading', { name: 'Leads' })).toBeVisible();
  await page.goto('/settings/users');
  await expect(page.getByRole('button', { name: /Invite/ })).toHaveCount(0);
  const answer = await page.request.get('/api/v1/users');
  expect(answer.status()).toBe(403);
  await context.close();
});
