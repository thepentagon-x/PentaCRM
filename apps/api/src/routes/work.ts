import * as s from '@pentacrm/application';
import * as c from '@pentacrm/contracts';
import { invalid } from '@pentacrm/domain';
import type { FastifyReply } from 'fastify';
import type { Readable } from 'node:stream';
import { z } from 'zod';
import { contextOf, readUpload, router, type App, type AppDeps } from '../http';
import { attachmentHeader } from './records';

const params = c.idParams;
const reportParams = z.object({ key: c.reportKey });
const TYPES = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

/** Dashboard, reports, exports, imports, email and messages. */
export function workRoutes(app: App, deps: AppDeps): void {
  const reports = router(app, deps, 'Reports');
  reports('GET /dashboard', {
    summary: 'Totals, trends and follow-ups for a period, from the records you can see',
    query: c.rangeQuery,
    returns: c.dashboard,
    run: (ctx, { query }) => s.getDashboard(ctx, query),
  });
  reports('GET /reports/:key', {
    summary: 'One report',
    params: reportParams,
    query: c.rangeQuery,
    returns: c.report,
    run: (ctx, { params: { key }, query }) => s.getReport(ctx, key, query),
  });

  const download = (reply: FastifyReply, name: string, format: 'csv' | 'xlsx', stream: Readable) =>
    reply
      .type(TYPES[format])
      .header('content-disposition', attachmentHeader(`${name}-${new Date().toISOString().slice(0, 10)}.${format}`))
      .header('cache-control', 'private, no-store')
      .send(stream);
  for (const [kind, run] of [
    ['leads', s.exportLeads],
    ['deals', s.exportDeals],
  ] as const)
    app.get(
      `/${kind}/export`,
      { schema: { tags: ['Reports'], summary: `Download ${kind} as CSV or Excel`, querystring: c.exportQuery } },
      async (request, reply) =>
        download(reply, kind, request.query.format, await run(contextOf(deps, request), request.query)),
    );
  app.get(
    '/reports/:key/export',
    {
      schema: {
        tags: ['Reports'],
        summary: 'Download a report as CSV or Excel',
        params: reportParams,
        querystring: c.reportExportQuery,
      },
    },
    async (request, reply) => {
      const { key } = request.params;
      return download(
        reply,
        key,
        request.query.format,
        await s.exportReport(contextOf(deps, request), key, request.query),
      );
    },
  );

  app.post(
    '/imports/preview',
    {
      schema: {
        tags: ['Imports'],
        summary: 'Read a CSV or Excel file and suggest what each column means (multipart/form-data, "file")',
        consumes: ['multipart/form-data'],
        response: { 200: c.importPreview },
      },
    },
    async (request) => {
      const upload = await readUpload(request, s.MAX_FILE_BYTES);
      if (!upload) throw invalid('Choose a file');
      return s.previewImport(contextOf(deps, request), upload);
    },
  );
  const imports = router(app, deps, 'Imports');
  imports('POST /imports', {
    summary: 'Start importing a previewed file',
    body: c.importInput,
    returns: c.importJob,
    status: 202,
    run: (ctx, { body }) => s.startImport(ctx, body),
  });
  imports('GET /imports/:id', {
    summary: 'Progress of an import',
    params,
    returns: c.importJob,
    run: (ctx, { params: { id } }) => s.getImport(ctx, id),
  });

  const email = router(app, deps, 'Email');
  email('GET /emails/threads', {
    summary: 'Your mailbox, or the email on one record',
    query: c.threadListQuery,
    returns: c.paged(c.threadListItem),
    run: (ctx, { query }) => s.listThreads(ctx, query),
  });
  email('GET /emails/threads/:id', {
    summary: 'One conversation',
    params,
    returns: c.thread,
    run: (ctx, { params: { id } }) => s.getThread(ctx, id),
  });
  email('PATCH /emails/threads/:id', {
    summary: 'Mark a conversation read or unread',
    params,
    body: z.object({ isRead: z.boolean() }),
    run: (ctx, { params: { id }, body }) => s.markThread(ctx, id, body.isRead),
  });
  email('POST /emails', {
    summary: 'Save a draft or queue an email',
    body: c.composeInput,
    returns: z.object({ threadId: c.id }),
    status: 202,
    idempotent: true,
    run: (ctx, { body }) => s.composeEmail(ctx, body),
  });
  email('DELETE /emails/:id', {
    summary: 'Discard a draft',
    params,
    run: (ctx, { params: { id } }) => s.deleteDraft(ctx, id),
  });

  const messages = router(app, deps, 'Messages');
  messages('GET /messages/conversations', {
    summary: 'Recent conversations, one for each lead',
    returns: c.listOf(c.conversation),
    run: async (ctx) => ({ data: await s.listConversations(ctx) }),
  });
  messages('GET /messages', {
    summary: 'Messages with one lead',
    query: z.object({ leadId: c.id }),
    returns: c.messageHistory,
    run: (ctx, { query }) => s.listMessages(ctx, query.leadId),
  });
  messages('GET /messages/templates', {
    summary: 'Approved templates that can be filled in here',
    returns: c.listOf(c.messageTemplate),
    config: { rateLimit: { max: deps.config.RATE_LIMIT_CONNECTORS, timeWindow: '1 minute' } },
    run: async (ctx) => ({ data: await s.listTemplates(ctx) }),
  });
  messages('POST /messages', {
    summary: 'Queue a message',
    body: c.sendMessageInput,
    returns: c.message,
    status: 202,
    idempotent: true,
    run: (ctx, { body }) => s.sendMessage(ctx, body),
  });
}
