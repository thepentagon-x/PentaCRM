import * as s from '@pentacrm/application';
import * as c from '@pentacrm/contracts';
import { z } from 'zod';
import { router, type App, type AppDeps } from '../http';

/** Automations and the reports people are told about. */
export function automationRoutes(app: App, deps: AppDeps): void {
  const automations = router(app, deps, 'Automations');
  automations('GET /automations', {
    summary: 'Every automation with its number of runs',
    returns: c.listOf(c.automation),
    run: async (ctx) => ({ data: await s.listAutomations(ctx) }),
  });
  automations('POST /automations', {
    summary: 'Create an automation',
    body: c.automationInput,
    returns: c.automation,
    status: 201,
    idempotent: true,
    run: (ctx, { body }) => s.saveAutomation(ctx, null, body),
  });
  automations('GET /automations/:id', {
    summary: 'One automation',
    params: c.idParams,
    returns: c.automation,
    run: (ctx, { params: { id } }) => s.getAutomation(ctx, id),
  });
  automations('PUT /automations/:id', {
    summary: 'Save an automation. Runs that already started keep their steps',
    params: c.idParams,
    body: c.automationInput,
    returns: c.automation,
    run: (ctx, { params: { id }, body }) => s.saveAutomation(ctx, id, body),
  });
  automations('PATCH /automations/:id', {
    summary: 'Turn an automation on or off. Off also stops its waiting runs',
    params: c.idParams,
    body: z.object({ isEnabled: z.boolean() }),
    run: (ctx, { params: { id }, body }) => s.switchAutomation(ctx, id, body.isEnabled),
  });
  automations('DELETE /automations/:id', {
    summary: 'Delete an automation with its runs',
    params: c.idParams,
    run: (ctx, { params: { id } }) => s.deleteAutomation(ctx, id),
  });
  automations('GET /automations/:id/executions', {
    summary: 'Runs, newest first, with what each step did',
    params: c.idParams,
    query: c.pageQuery,
    returns: c.paged(c.execution),
    run: (ctx, { params: { id }, query }) => s.listExecutions(ctx, id, query),
  });
  automations('POST /automations/:id/executions/:runId/retry', {
    summary: 'Continue a failed run at the step that failed',
    params: z.object({ id: c.id, runId: c.id }),
    run: (ctx, { params: { id, runId } }) => s.retryExecution(ctx, id, runId),
  });

  const reports = router(app, deps, 'Reports');
  reports('GET /report-schedules', {
    summary: 'Reports you are told about',
    returns: c.listOf(c.reportSchedule),
    run: async (ctx) => ({ data: await s.listReportSchedules(ctx) }),
  });
  reports('PUT /report-schedules/:key', {
    summary: 'Be told each day, week or month that a report is ready, or stop it with null',
    params: z.object({ key: c.reportKey }),
    body: z.object({ frequency: c.reportFrequency.nullable() }),
    run: (ctx, { params: { key }, body }) => s.setReportSchedule(ctx, key, body.frequency),
  });
}
