import { expect, test } from '@playwright/test';

/** One lead on its way through the screens: handed over, worked on, written to and turned into a deal. */
test('a lead is assigned, gets a task and an email, and becomes a deal', async ({ page }, info) => {
  const name = `Journey ${info.project.name}`;
  const email = `journey-${info.project.name}@example.org`;
  const created = await page.request.post('/api/v1/leads', {
    headers: { 'x-pentacrm': '1' },
    data: { fullName: name, email },
  });
  const { id } = await created.json();

  // Assigned by hand
  await page.goto(`/leads/${id}`);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const edit = page.getByRole('dialog');
  await edit.getByLabel('Assigned to').selectOption({ label: 'Priya Nair' });
  await edit.getByRole('button', { name: 'Save lead' }).click();
  await expect(edit).toBeHidden();
  await page.getByRole('tab', { name: 'Activity' }).click();
  await expect(page.getByText(/assigned this lead to Priya Nair/)).toBeVisible();

  // Moved to another stage from the record, which also works without a mouse
  await page.getByLabel('Stage', { exact: true }).selectOption({ label: 'Contacted' });
  await expect(page.getByText(/moved this lead from New to Contacted/)).toBeVisible();

  // A task, added and done
  await page.getByRole('tab', { name: 'Tasks' }).click();
  await page.getByRole('button', { name: /(New|Add) task/ }).click();
  const task = page.getByRole('dialog');
  await task.getByLabel('Title').fill('Send the offer');
  await task.getByRole('button', { name: 'Add task' }).click();
  const box = page.getByRole('checkbox', { name: 'Mark "Send the offer" as done' });
  await box.click();
  await expect(box).toBeChecked();
  await page.reload();
  await page.getByRole('tab', { name: 'Tasks' }).click();
  await expect(box).toBeChecked();

  // An email that the worker sends through the pretend mailbox
  await page.goto('/email');
  await page.getByRole('button', { name: 'New email' }).click();
  const mail = page.getByRole('dialog');
  await mail.getByLabel('To', { exact: true }).fill(email);
  await mail.getByLabel('Subject').fill(`Offer for ${name}`);
  await mail.getByLabel('Message').fill('Here it is.');
  await mail.getByRole('button', { name: 'Send email' }).click();
  await expect(page.getByText('Email queued to send')).toBeVisible();
  await page.goto('/email?folder=sent');
  await page.getByText(`Offer for ${name}`).click();
  await page.waitForURL(/\/email\/[0-9a-f-]{36}/);
  await expect(page.getByText('Here it is.')).toBeVisible();
  await expect(async () => {
    const thread = await page.request.get(`/api/v1/emails/threads/${new URL(page.url()).pathname.split('/').pop()}`);
    expect((await thread.json()).messages).toMatchObject([{ status: 'SENT' }]);
  }).toPass({ timeout: 15_000 });

  // A deal, with the lead still there
  await page.goto(`/leads/${id}`);
  await page.getByRole('button', { name: 'Create deal' }).click();
  const deal = page.getByRole('dialog');
  await deal.getByLabel(/^Value/).fill('2500');
  await deal.getByRole('button', { name: 'Create deal' }).click();
  await page.waitForURL(/\/deals\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name })).toBeVisible();
  const lead = await (await page.request.get(`/api/v1/leads/${id}`)).json();
  expect(lead.deals).toHaveLength(1);
  expect(lead.owner.name).toBe('Priya Nair');
});
