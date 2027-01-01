import { expect, test } from '@playwright/test';

test('an automation built on screen runs for a new lead', async ({ page }, info) => {
  const name = `Welcome ${info.project.name} ${Date.now()}`;
  await page.goto('/automations/new');
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Add a step').selectOption('create_task');
  await page.getByLabel('Title').fill('Greet {{lead.fullName}}');
  await page.getByRole('switch').click();
  await page.getByRole('button', { name: 'Save automation' }).click();
  await expect(page.getByText('Automation saved')).toBeVisible();
  await page.waitForURL(/automations\/[0-9a-f-]{36}$/);

  const created = await page.request.post('/api/v1/leads', {
    headers: { 'x-pentacrm': '1' },
    data: { fullName: `Auto ${info.project.name}` },
  });
  const { id } = await created.json();
  const run = page.locator('details', { hasText: `Auto ${info.project.name}` });
  await expect(run.getByText('Succeeded')).toBeVisible({ timeout: 25_000 });
  await run.locator('summary').click();
  await expect(run.getByText('Create a task: done')).toBeVisible();

  await page.goto(`/leads/${id}`);
  await page.getByRole('tab', { name: 'Tasks' }).click();
  await expect(page.getByText(`Greet Auto ${info.project.name}`)).toBeVisible();
  await page.goto('/automations');
  const mine = page.getByRole('switch', { name: `Run ${name}` });
  await mine.click();
  await expect(mine).not.toBeChecked();
});

test('a report can be downloaded as Excel and announced each week', async ({ page }) => {
  // Not "this quarter": in its first days it holds no demo leads from Google Ads.
  const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
  await page.goto(`/reports?report=conversions&range=custom&from=${day(90)}&to=${day(0)}`);
  await expect(page.getByRole('columnheader', { name: 'Processed by Google' })).toBeVisible();
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Excel' }).click()]);
  expect(file.suggestedFilename()).toMatch(/^conversions-.*\.xlsx$/);
  const notify = page.getByLabel('Notify me about this report');
  await notify.selectOption('WEEKLY');
  await expect(page.getByText('Saved. You get')).toBeVisible();
  await page.reload();
  await expect(notify).toHaveValue('WEEKLY');
});
