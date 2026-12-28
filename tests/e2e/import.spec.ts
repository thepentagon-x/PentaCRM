import { expect, test } from '@playwright/test';

test('a file is imported in the background and the leads appear', async ({ page }, info) => {
  const name = `Imported ${info.project.name}`;
  await page.goto('/leads/import');
  await page.locator('input[type=file]').setInputFiles({
    name: 'leads.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(`Name,Email\n${name},${info.project.name}@import.example\n`),
  });
  await page.getByRole('button', { name: 'Import 1 rows' }).click();
  await expect(page.getByText('Import finished')).toBeVisible({ timeout: 15_000 });
  await page.goto(`/leads?q=${encodeURIComponent(name)}`);
  await expect(page.getByText(name).first()).toBeVisible();
});
