import * as s from '@pentacrm/application';
import * as c from '@pentacrm/contracts';
import { z } from 'zod';
import { contextOf, router, type App, type AppDeps } from '../http';

const params = z.object({ key: z.string().max(60) });

/** Outside services: their settings, their state, and signing in to them. */
export function connectRoutes(app: App, deps: AppDeps): void {
  const add = router(app, deps, 'Integrations');
  const config = { rateLimit: { max: deps.config.RATE_LIMIT_CONNECTORS, timeWindow: '1 minute' } };

  app.get(
    '/connectors/oauth/callback',
    {
      config,
      schema: {
        tags: ['Integrations'],
        summary: 'Where a provider sends the browser back after signing in',
        querystring: z.object({
          state: z.string().max(4000).optional(),
          code: z.string().max(4000).optional(),
          error: z.string().max(200).optional(),
        }),
      },
    },
    async (request, reply) => reply.redirect(await s.finishConnecting(contextOf(deps, request), request.query)),
  );
  add('GET /connectors', {
    summary: 'Every integration and its state',
    returns: c.listOf(c.connector),
    run: async (ctx) => ({ data: await s.listConnectors(ctx) }),
  });
  add('GET /connectors/:key', {
    summary: 'One integration. Stored secrets are named, never returned',
    params,
    returns: c.connector,
    run: (ctx, { params: { key } }) => s.getConnector(ctx, key),
  });
  add('PUT /connectors/:key/config', {
    summary: 'Save settings and secrets',
    params,
    body: c.connectorConfigInput,
    returns: c.connector,
    config,
    run: (ctx, { params: { key }, body }) => s.saveConnectorConfig(ctx, key, body),
  });
  add('POST /connectors/:key/connect', {
    summary: 'Start signing in to the service',
    params,
    returns: z.object({ url: z.string() }),
    config,
    run: (ctx, { params: { key } }) => s.startConnecting(ctx, key),
  });
  add('POST /connectors/:key/check', {
    summary: 'Ask the service whether the saved access works',
    params,
    config,
    run: (ctx, { params: { key } }) => s.checkConnector(ctx, key),
  });
  add('POST /connectors/:key/sync', {
    summary: 'Fetch new data now',
    params,
    config,
    run: (ctx, { params: { key } }) => s.requestSync(ctx, key),
  });
  add('GET /connectors/:key/forms', {
    summary: 'Lead forms on the other side, and which field each answer fills',
    params,
    returns: c.outsideForms,
    config,
    run: (ctx, { params: { key } }) => s.listOutsideForms(ctx, key),
  });
  add('PUT /connectors/:key/mapping', {
    summary: 'Choose which field each answer fills',
    params,
    body: c.fieldMappingInput,
    run: (ctx, { params: { key }, body }) => s.saveFieldMapping(ctx, key, body.mapping),
  });
  add('GET /connectors/:key/events', {
    summary: 'Events the service sent, without their contents',
    params,
    query: c.pageQuery,
    returns: c.paged(c.webhookEvent),
    run: (ctx, { params: { key }, query }) => s.listWebhookEvents(ctx, key, query),
  });
  add('POST /connectors/:key/test-event', {
    summary: 'Send an invented event down the same path as a real one',
    params,
    config,
    run: (ctx, { params: { key } }) => s.sendSampleEvent(ctx, key),
  });
  add('POST /webhook-events/:id/replay', {
    summary: 'Process a failed event again',
    params: c.idParams,
    run: (ctx, { params: { id } }) => s.replayWebhookEvent(ctx, id),
  });
  add('PUT /connectors/:key/shared', {
    summary: 'Let the team send from the mailbox you connected, or stop that',
    params,
    body: c.shareMailboxInput,
    run: (ctx, { params: { key }, body }) => s.shareMailbox(ctx, key, body.isShared),
  });
  add('POST /connectors/:key/disconnect', {
    summary: 'Erase the stored access',
    params,
    config,
    run: (ctx, { params: { key } }) => s.disconnect(ctx, key),
  });
}
