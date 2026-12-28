import * as s from '@pentacrm/application';
import * as c from '@pentacrm/contracts';
import { invalid } from '@pentacrm/domain';
import { z } from 'zod';
import { contextOf, readUpload, router, type App, type AppDeps } from '../http';

const params = c.idParams;
const optionalParent = z.object({
  leadId: c.id.optional(),
  dealId: c.id.optional(),
  contactId: c.id.optional(),
  organizationId: c.id.optional(),
});

/** Notes, comments, calls, files and the timeline. */
export function recordRoutes(app: App, deps: AppDeps): void {
  const add = router(app, deps, 'Records');
  add('GET /activities', {
    summary: 'The timeline of one record, or of everything you can see',
    query: c.activityQuery.extend(optionalParent.shape),
    returns: c.paged(c.activity),
    run: (ctx, { query }) => s.listActivities(ctx, query),
  });

  add('GET /notes', {
    summary: 'Notes on a record. Private notes are shown only to their author',
    query: c.parentQuery,
    returns: c.listOf(c.note),
    run: async (ctx, { query }) => ({ data: await s.listNotes(ctx, query) }),
  });
  add('POST /notes', {
    summary: 'Add a note',
    body: c.noteInput,
    returns: c.note,
    status: 201,
    idempotent: true,
    run: (ctx, { body }) => s.createNote(ctx, body),
  });
  add('PATCH /notes/:id', {
    summary: 'Change your own note',
    params,
    body: c.notePatch,
    returns: c.note,
    run: (ctx, { params: { id }, body }) => s.updateNote(ctx, id, body),
  });
  add('DELETE /notes/:id', {
    summary: 'Delete your own note',
    params,
    run: (ctx, { params: { id } }) => s.deleteNote(ctx, id),
  });

  add('GET /comments', {
    summary: 'Comments on a lead or deal',
    query: c.parentQuery,
    returns: c.listOf(c.comment),
    run: async (ctx, { query }) => ({ data: await s.listComments(ctx, query) }),
  });
  add('POST /comments', {
    summary: 'Comment on a lead or deal, and mention people',
    body: c.commentInput,
    returns: c.comment,
    status: 201,
    idempotent: true,
    run: (ctx, { body }) => s.createComment(ctx, body),
  });
  add('DELETE /comments/:id', {
    summary: 'Delete your own comment',
    params,
    run: (ctx, { params: { id } }) => s.deleteComment(ctx, id),
  });

  add('GET /calls', {
    summary: 'Calls on a record',
    query: c.parentQuery,
    returns: c.listOf(c.call),
    run: async (ctx, { query }) => ({ data: await s.listCalls(ctx, query) }),
  });
  add('POST /calls', {
    summary: 'Log a call',
    body: c.callInput,
    returns: z.object({ id: c.id }),
    status: 201,
    idempotent: true,
    run: (ctx, { body }) => s.logCall(ctx, body),
  });

  add('POST /calls/start', {
    summary: 'Ring your own phone, then the customer’s',
    body: c.startCallInput,
    returns: z.object({ id: c.id }),
    status: 202,
    idempotent: true,
    config: { rateLimit: { max: deps.config.RATE_LIMIT_CONNECTORS, timeWindow: '1 minute' } },
    run: (ctx, { body }) => s.startCall(ctx, body),
  });
  app.get(
    '/calls/:id/recording',
    {
      config: { rateLimit: { max: deps.config.RATE_LIMIT_CONNECTORS, timeWindow: '1 minute' } },
      schema: { tags: ['Records'], summary: 'Listen to a recorded call', params },
    },
    async (request, reply) =>
      reply
        .type('audio/mpeg')
        .header('cache-control', 'private, no-store')
        .send(await s.openRecording(contextOf(deps, request), request.params.id)),
  );

  add('GET /attachments', {
    summary: 'Files on a record',
    query: c.parentQuery,
    returns: c.listOf(c.attachment),
    run: async (ctx, { query }) => ({ data: await s.listAttachments(ctx, query) }),
  });
  add('DELETE /attachments/:id', {
    summary: 'Delete a file',
    params,
    run: (ctx, { params: { id } }) => s.deleteAttachment(ctx, id),
  });
  app.post(
    '/attachments',
    {
      schema: {
        tags: ['Records'],
        summary: 'Attach a file (multipart/form-data: record ID fields first, then "file")',
        consumes: ['multipart/form-data'],
        response: { 201: c.attachment },
      },
    },
    async (request, reply) => {
      const upload = await readUpload(request, s.MAX_FILE_BYTES);
      if (!upload) throw invalid('Choose a file');
      const parent = optionalParent.safeParse(upload.fields);
      if (!parent.success) throw invalid('That record does not exist');
      return reply.code(201).send(await s.addAttachment(contextOf(deps, request), parent.data, upload));
    },
  );
  app.get(
    '/attachments/:id/download',
    { schema: { tags: ['Records'], summary: 'Download a file', params } },
    async (request, reply) => {
      const file = await s.openAttachment(contextOf(deps, request), request.params.id);
      return reply
        .type('application/octet-stream')
        .header('content-length', file.sizeBytes)
        .header('content-disposition', attachmentHeader(file.fileName))
        .header('cache-control', 'private, no-store')
        .send(file.stream);
    },
  );
}

/** Always a download, never shown in the page, so an uploaded HTML file cannot run as the CRM. */
export const attachmentHeader = (name: string) =>
  `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)}`;
