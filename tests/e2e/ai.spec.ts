import { expect, test, type Page } from '@playwright/test';

const lead = async (page: Page, data: object) => {
  const created = await page.request.post('/api/v1/leads', { headers: { 'x-pentacrm': '1' }, data });
  return ((await created.json()) as { id: string }).id;
};
const openAssistant = async (page: Page) => {
  const menu = page.getByRole('button', { name: 'Open navigation' });
  await expect(page.getByRole('heading').first()).toBeVisible();
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('button', { name: 'Ask the assistant' }).click();
  return page.getByRole('dialog', { name: 'Ask the assistant' });
};

test('answers a question, and changes something only after Confirm', async ({ page }) => {
  await page.goto('/tasks');
  const panel = await openAssistant(page);
  await panel.getByLabel('Your question').fill('How many open leads?');
  await panel.getByLabel('Your question').press('Enter');
  await expect(panel.getByText('You have three open leads.')).toBeVisible();
  await panel.getByLabel('Your question').fill('Remind me to call Ana');
  await panel.getByRole('button', { name: 'Ask', exact: true }).click();
  const change = panel.getByRole('region', { name: 'Add a task' });
  await expect(change.getByText('2031-05-02 10:00')).toBeVisible();
  await change.getByRole('button', { name: 'Confirm' }).click();
  await expect(change.getByRole('button', { name: 'Confirm' })).toHaveCount(0);
  await expect(change.getByRole('status')).toBeVisible();
  // The chat is still there after closing the panel.
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await openAssistant(page);
  await expect(panel.getByText('You have three open leads.')).toBeVisible();
});

test('an expired key is explained in the panel and on top of the page', async ({ page }) => {
  await page.goto('/tasks');
  const panel = await openAssistant(page);
  await panel.getByLabel('Your question').fill('Try the expired key');
  await panel.getByLabel('Your question').press('Enter');
  await expect(panel.getByRole('alert')).toContainText('The Claude API key does not work');
  await expect(panel.getByRole('alert')).toContainText('expired');

  // Other tests get answers at the same time, which clears the warning, so here it is fixed.
  const alert = { level: 'error', title: 'The Claude API key does not work', message: 'Create a new one.' };
  await page.route('**/api/v1/ai/status', (route) => route.fulfill({ json: { isOn: true, alert } }));
  await page.goto('/leads');
  const bar = page.getByRole('main').getByRole('alert');
  await expect(bar).toContainText('The Claude API key does not work. Create a new one.');
  await expect(bar.getByRole('link', { name: 'AI settings' })).toBeVisible();
  await bar.getByRole('button', { name: 'Hide this message' }).click();
  await expect(bar).toHaveCount(0);
});

test('a draft goes into the message box, can be changed, and is sent by the person', async ({ page }, info) => {
  const id = await lead(page, { fullName: `Draft ${info.project.name}`, email: `d-${Date.now()}@example.com` });
  let sent = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST' && /\/api\/v1\/(emails|messages)$/.test(r.url())) sent++;
  });
  await page.goto(`/leads/${id}`);
  await page.getByRole('tab', { name: 'Emails' }).click();
  await page.getByRole('button', { name: 'New email' }).click();
  const box = page.getByLabel('Message', { exact: true });
  await box.fill('My own words');
  await page.getByRole('button', { name: 'Draft with AI' }).click();
  await page.getByLabel('What should it say?').fill('Offer a call');
  await page.getByRole('button', { name: 'Write draft' }).click();
  await expect(box).toHaveValue(/thank you for your message/);
  await expect(page.getByText('It is sent only when you press Send.')).toBeVisible();
  await expect(page.getByText('Fill in the parts in [brackets] first.')).toBeVisible();
  await box.fill('Changed by a person');
  await expect(box).toHaveValue('Changed by a person');
  expect(sent).toBe(0);
});

test('a WhatsApp draft is never sent by itself, with Enter or with a click', async ({ page }) => {
  const get = async <T>(path: string) => (await (await page.request.get(`/api/v1${path}`)).json()) as T;
  const { data } = await get<{ data: { lead: { id: string } }[] }>('/messages/conversations');
  let id = '';
  for (const { lead: person } of data)
    if ((await get<{ mayWriteFreely: boolean }>(`/messages?leadId=${person.id}`)).mayWriteFreely) id = person.id;
  expect(id, 'the demo records need someone who wrote within 24 hours').not.toBe('');
  let sent = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/v1/messages')) sent++;
  });
  await page.goto(`/leads/${id}`);
  await page.getByRole('tab', { name: 'Messages' }).click();
  const box = page.getByLabel('Message', { exact: true });
  await box.fill('Words that must not be sent');
  await page.getByRole('button', { name: 'Draft with AI' }).click();
  await page.getByLabel('What should it say?').fill('Offer a call');
  await page.getByLabel('What should it say?').press('Enter');
  await expect(box).toHaveValue(/thank you for your message/);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(box).toHaveValue('Words that must not be sent');
  await page.getByRole('button', { name: 'Draft with AI' }).click();
  await page.getByRole('button', { name: 'Write draft' }).click();
  await expect(box).toHaveValue(/thank you for your message/);
  await box.fill('Changed by a person');
  await expect(box).toHaveValue('Changed by a person');
  expect(sent).toBe(0);
});

test('summarises and judges a lead', async ({ page }, info) => {
  const id = await lead(page, { fullName: `Judge ${info.project.name}`, description: 'Please call me this week' });
  await page.goto(`/leads/${id}`);
  await page.getByRole('button', { name: 'Summarise' }).click();
  await expect(page.getByText('waiting for our offer.')).toBeVisible();
  await page.getByRole('button', { name: 'Judge enquiry' }).click();
  await expect(page.getByText('AI: Hot')).toBeVisible();
  await expect(page.getByText('Asks for a call this week')).toBeVisible();
});

test('fills in an automation from a description, switched off', async ({ page }) => {
  await page.goto('/automations/new');
  await page.getByLabel('What should happen, and when?').fill('Call every new lead within 2 hours');
  await page.getByRole('button', { name: 'Fill in the form' }).click();
  await expect(page.getByLabel('Name')).toHaveValue('Call new leads');
  await expect(page.getByLabel('Title')).toHaveValue('Call them');
  await expect(page.getByRole('switch')).not.toBeChecked();
  await expect(page.getByText('Send a text message')).toBeVisible();
});
