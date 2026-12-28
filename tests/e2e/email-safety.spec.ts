import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';

/** Opening a hostile message must run nothing, contact nobody and post nothing. The answer is mocked. */
test.fixme('a formatted email cannot run scripts or call home', async ({ page }) => {
  const id = '11111111-1111-4111-8111-111111111111';
  // A real listener: the browser also announces requests that its policy then blocks.
  const calls: string[] = [];
  const tracker = createServer((req, res) => {
    calls.push(req.url ?? '');
    res.end();
  });
  tracker.on('connection', () => calls.push('connection'));
  await new Promise<void>((done) => tracker.listen(0, '127.0.0.1', done));
  const host = `http://127.0.0.1:${(tracker.address() as AddressInfo).port}`;
  await fetch(host);
  expect(calls.length, 'the listener works').toBeGreaterThan(0);
  calls.length = 0;
  await page.route(`**/api/v1/emails/threads/${id}`, (route) =>
    route.fulfill({
      json: {
        id,
        subject: 'Hello',
        snippet: '',
        participants: [],
        isRead: true,
        messageCount: 1,
        hasAttachments: false,
        hasDraft: false,
        lead: null,
        deal: null,
        contact: null,
        lastMessageAt: new Date().toISOString(),
        messages: [
          {
            id,
            direction: 'INBOUND',
            status: 'RECEIVED',
            fromAddress: 'a@example.com',
            fromName: 'A',
            to: [],
            cc: [],
            bcc: [],
            subject: 'Hello',
            bodyText: 'plain',
            sentAt: null,
            error: null,
            attachments: [],
            bodyHtml: `<b>Formatted</b><script>top.document.title='hacked'</script><img src="${host}/p.gif" onerror="top.document.title='hacked'">
              <link rel="preconnect" href="${host}"><meta http-equiv="refresh" content="0;url=${host}/r">
              <style>body{background:url(${host}/c)}</style><iframe src="${host}/i"></iframe>
              <form action="${host}/f"><input name="password"></form>`,
          },
        ],
      },
    }),
  );
  await page.goto(`/email/${id}`);
  await page.getByRole('button', { name: /Show formatting/ }).click();
  const mail = page.frameLocator('iframe[title="Formatted message"]');
  await expect(mail.getByText('Formatted')).toBeVisible();
  await expect(mail.locator('script, link, iframe, form, input, meta[http-equiv="refresh"]')).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(calls).toEqual([]);
  tracker.close();
  await expect(page).not.toHaveTitle('hacked');
});
