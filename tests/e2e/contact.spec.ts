import { expect, test } from '@playwright/test';

test('a template and a call go through the worker, labelled Demo', async ({ page }, info) => {
  const headers = { 'x-pentacrm': '1' };
  const phone = info.project.name === 'phone' ? '+16505551201' : '+16505551202';
  await page.request.patch('/api/v1/auth/me', { headers, data: { phone: '+12025550111' } });
  const created = await page.request.post('/api/v1/leads', {
    headers,
    data: { fullName: `Contact ${info.project.name}`, phone },
  });
  const { id } = await created.json();
  await page.goto(`/leads/${id}`);
  await page.getByRole('tab', { name: 'Messages' }).click();
  await expect(page.getByText('reach nobody')).toBeVisible();
  await page.getByLabel('Template').selectOption({ label: 'Demo follow up (en_US)' });
  await page.getByLabel('Text for {{1}}').fill('Ana');
  await page.getByRole('button', { name: 'Send template' }).click();
  await expect(page.getByText('Hi Ana, is now a good time to talk?')).toBeVisible();
  await expect(async () => {
    const { data } = await (await page.request.get(`/api/v1/messages?leadId=${id}`)).json();
    expect(data).toMatchObject([{ status: 'SENT' }]);
  }).toPass({ timeout: 15_000 });

  await page.getByRole('tab', { name: 'Calls' }).click();
  await page.getByRole('button', { name: 'Call', exact: true }).click();
  await expect(page.getByText('Outgoing call')).toBeVisible();
  await expect(page.getByText('Completed')).toBeVisible({ timeout: 25_000 });
  await expect(page.getByRole('main').getByText('Demo', { exact: true })).toBeVisible();
});

test('an admin chooses where the answers of a Meta form go', async ({ page }) => {
  await page.goto('/settings/integrations/meta-lead-ads');
  const question = page.getByLabel('How many people work with you?');
  await question.selectOption('jobTitle');
  await page.getByRole('button', { name: 'Save fields' }).click();
  await expect(page.getByText('Fields saved')).toBeVisible();
  await page.reload();
  await expect(question).toHaveValue('jobTitle');
});
