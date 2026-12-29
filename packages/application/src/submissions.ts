/** The website forms API: any form, any fields, one lead for each submission. */
import type { IncomingRequest } from '@pentacrm/connector-sdk';
import type * as c from '@pentacrm/contracts';
import type { WebhookEvent } from '@pentacrm/database';
import { DomainError, SYSTEM_ACTOR, notFound } from '@pentacrm/domain';
import { z } from 'zod';
import { iso, pageArgs, type Deps } from './context';
import { processWebhookEvent, storeEvents, withWebhook } from './webhooks';

const KEY = 'website-forms';
const OPTIONS = {
  name: 'A connected website forms integration was',
  refuse: (message: string) => new DomainError('UNAUTHENTICATED', message),
};
const stored = z.object({
  submissionId: z.string().nullable(),
  formType: z.string().nullable(),
  source: z.string().nullable(),
  fields: z.array(z.string()),
});

function submissionOut(event: WebhookEvent): c.Submission {
  const { submissionId, formType, source, fields } = stored.parse(event.payload);
  return {
    id: event.id,
    submissionId,
    formType,
    source,
    fields,
    status: event.resultLeadId ? 'created' : event.status === 'FAILED' ? 'failed' : 'waiting',
    leadId: event.resultLeadId,
    error: event.error,
    receivedAt: iso(event.receivedAt),
  };
}
const MESSAGES = {
  created: 'The lead was added',
  waiting: 'The submission is stored and the lead will be added shortly',
  failed: 'The submission is stored, but the lead could not be added. An admin can process it again.',
};

export async function receiveSubmission(deps: Deps, request: IncomingRequest): Promise<c.SubmissionResult> {
  const { externalId, isRepeat } = await withWebhook(
    deps,
    KEY,
    async ({ operations, session, row }) => {
      const [event] = operations.webhooks?.receive(session, request) ?? [];
      if (!event) throw notFound(OPTIONS.name);
      const saved = await storeEvents({ ...deps, actor: SYSTEM_ACTOR }, row, [event]);
      return { externalId: event.externalId, isRepeat: saved === 0 };
    },
    OPTIONS,
  );
  const where = { connectorKey_externalId: { connectorKey: KEY, externalId } };
  const { id } = await deps.db.webhookEvent.findUniqueOrThrow({ where, select: { id: true } });
  // Processed here so the sender learns the result. The worker has the same event and tries again if this fails.
  if (!isRepeat) await processWebhookEvent(deps, id, false).catch(() => undefined);
  const result = submissionOut(await deps.db.webhookEvent.findUniqueOrThrow({ where }));
  return {
    ...result,
    isRepeat,
    message: isRepeat && result.status === 'created' ? 'This submission was already added' : MESSAGES[result.status],
  };
}

export async function listSubmissions(
  deps: Deps,
  headers: IncomingRequest['headers'],
  q: c.SubmissionQuery,
): Promise<c.Paged<c.Submission>> {
  await withWebhook(
    deps,
    KEY,
    ({ operations, session }) => {
      if (!operations.webhooks?.verify) throw notFound(OPTIONS.name);
      operations.webhooks.verify(session, headers);
    },
    OPTIONS,
  );
  const where = {
    connectorKey: KEY,
    AND: (['formType', 'source', 'submissionId'] as const).flatMap((name) =>
      q[name] ? [{ payload: { path: [name], equals: q[name] } }] : [],
    ),
  };
  const [rows, total] = await Promise.all([
    deps.db.webhookEvent.findMany({ where, orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }], ...pageArgs(q) }),
    deps.db.webhookEvent.count({ where }),
  ]);
  return { data: rows.map(submissionOut), page: q.page, pageSize: q.pageSize, total };
}
