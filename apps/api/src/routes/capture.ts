import * as s from '@pentacrm/application';
import * as c from '@pentacrm/contracts';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { router, type App, type AppDeps } from '../http';

const formKey = z.object({ key: z.string().max(80) });

/** Lead forms and webhooks. The public ones have no session: each checks the caller in its own way. */
export function captureRoutes(app: App, deps: AppDeps): void {
  const forms = router(app, deps, 'Lead forms');
  forms('GET /forms', {
    summary: 'Every lead form',
    returns: c.listOf(c.leadForm),
    run: async (ctx) => ({ data: await s.listForms(ctx) }),
  });
  forms('POST /forms', {
    summary: 'Create a form as a draft',
    body: c.leadFormInput,
    returns: c.leadForm,
    status: 201,
    idempotent: true,
    run: (ctx, { body }) => s.createForm(ctx, body),
  });
  forms('GET /forms/:id', {
    summary: 'One form',
    params: c.idParams,
    returns: c.leadForm,
    run: (ctx, { params: { id } }) => s.getForm(ctx, id),
  });
  forms('PUT /forms/:id', {
    summary: 'Save a form. A published one changes at once',
    params: c.idParams,
    body: c.leadFormInput,
    returns: c.leadForm,
    run: (ctx, { params: { id }, body }) => s.saveForm(ctx, id, body),
  });
  for (const [action, status] of [
    ['publish', 'PUBLISHED'],
    ['disable', 'DISABLED'],
  ] as const)
    forms(`POST /forms/:id/${action}`, {
      summary: status === 'PUBLISHED' ? 'Start accepting answers' : 'Stop accepting answers',
      params: c.idParams,
      returns: c.leadForm,
      run: (ctx, { params: { id } }) => s.setFormStatus(ctx, id, status),
    });
  forms('DELETE /forms/:id', {
    summary: 'Delete a form. Its leads stay',
    params: c.idParams,
    run: (ctx, { params: { id } }) => s.deleteForm(ctx, id),
  });

  const conversions = router(app, deps, 'Conversions');
  conversions('GET /conversions', {
    summary: 'Conversion uploads, or those of one lead',
    query: c.conversionListQuery,
    returns: c.paged(c.conversion),
    run: (ctx, { query }) => s.listConversions(ctx, query),
  });
  conversions('GET /conversions/:id', {
    summary: 'One upload with its history',
    params: c.idParams,
    returns: c.conversion,
    run: (ctx, { params: { id } }) => s.getConversion(ctx, id),
  });
  conversions('POST /conversions/:id/retry', {
    summary: 'Send a failed conversion again',
    params: c.idParams,
    run: (ctx, { params: { id } }) => s.retryConversion(ctx, id),
  });

  void app.register(async (scope) => publicForms(scope as App, deps), { prefix: '/public/forms' });
  void app.register(async (scope) => webhooks(scope as App, deps), { prefix: '/webhooks' });
  void app.register(async (scope) => submissions(scope as App, deps), { prefix: '/submissions' });
}

/** Called by visitors' browsers on other websites, so the answer depends on which website it is. */
function publicForms(app: App, deps: AppDeps): void {
  const tags = ['Public'];
  const access = (request: FastifyRequest): s.FormAccess => ({
    origin: request.headers.origin,
    allowedOrigins: deps.config.FORM_ALLOWED_ORIGINS,
  });
  app.addHook('onRequest', async (request, reply) => {
    reply.header('vary', 'Origin');
    // The script on another site reads this answer.
    reply.header('cross-origin-resource-policy', 'cross-origin');
    const { key } = request.params as { key: string };
    const { origin } = request.headers;
    if (!origin || !(await s.mayUseForm(deps, key, access(request)))) return;
    reply.header('access-control-allow-origin', origin);
    if (request.method === 'OPTIONS')
      reply
        .header('access-control-allow-methods', 'GET, POST')
        .header('access-control-allow-headers', 'content-type')
        .header('access-control-max-age', '600');
  });
  for (const url of ['/:key', '/:key/submissions'])
    app.options(url, { config: { public: true }, schema: { hide: true, params: formKey } }, (_request, reply) =>
      reply.code(204).send(null),
    );
  app.get(
    '/:key',
    {
      config: { public: true },
      schema: {
        tags,
        summary: 'The fields of a published form',
        security: [],
        params: formKey,
        response: { 200: c.publicForm },
      },
    },
    (request) => s.publicForm(deps, request.params.key, access(request)),
  );
  app.post(
    '/:key/submissions',
    {
      bodyLimit: 100_000,
      config: { public: true, rateLimit: { max: deps.config.RATE_LIMIT_FORMS, timeWindow: '1 minute' } },
      schema: {
        tags,
        summary: 'Send an answer. Repeating it with the same submissionKey adds nothing',
        security: [],
        params: formKey,
        body: c.formSubmission,
        response: { 200: c.formResult },
      },
    },
    (request) => s.submitForm(deps, request.params.key, request.body, access(request)),
  );
}

/** Signatures cover the exact bytes, so the connector gets the body before anything parses it. */
function keepBytes(app: App): void {
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_request, body, done) => done(null, body));
}
const received = (deps: AppDeps, request: FastifyRequest) => ({
  url: deps.webOrigin + request.url,
  body: Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0),
  headers: Object.fromEntries(
    Object.entries(request.headers).map(([name, value]) => [name, Array.isArray(value) ? value[0] : value]),
  ),
});

/** Called by the server behind the company's own website forms, with the key in a header. */
function submissions(app: App, deps: AppDeps): void {
  keepBytes(app);
  const config = { public: true, rateLimit: { max: deps.config.RATE_LIMIT_WEBHOOKS, timeWindow: '1 minute' } };
  const security = [{ apiKey: [] }];
  app.get(
    '/',
    {
      config,
      schema: {
        tags: ['Public'],
        summary: 'Submissions of the last 30 days and the lead that each became, newest first',
        security,
        querystring: c.submissionQuery,
        response: { 200: c.paged(c.submission) },
      },
    },
    (request) => s.listSubmissions(deps, received(deps, request).headers, request.query),
  );
  app.post(
    '/',
    {
      bodyLimit: 100_000,
      config,
      schema: {
        tags: ['Public'],
        summary: 'Add a form submission as a lead',
        description:
          'Send any JSON object. Usual names such as name, email, phone, message, source, formType, utm_source and ' +
          'campaign fill the lead, custom fields match by name, and everything else is kept in the description. ' +
          'Blank, null and missing fields are fine. Repeating a submissionId adds nothing.',
        security,
        response: { 200: c.submissionResult, 201: c.submissionResult, 202: c.submissionResult },
      },
    },
    async (request, reply) => {
      const result = await s.receiveSubmission(deps, received(deps, request));
      return reply.code(result.status !== 'created' ? 202 : result.isRepeat ? 200 : 201).send(result);
    },
  );
}

/** Called by outside services. Their connector proves who sent the request. */
function webhooks(app: App, deps: AppDeps): void {
  keepBytes(app);
  app.get(
    '/:key',
    {
      config: { public: true, rateLimit: { max: deps.config.RATE_LIMIT_WEBHOOKS, timeWindow: '1 minute' } },
      schema: {
        tags: ['Public'],
        summary: 'Proves to a service that the address belongs to this CRM',
        security: [],
        params: formKey,
      },
    },
    async (request, reply) => {
      const query = new URL(request.url, deps.webOrigin).searchParams;
      return reply.type('text/plain').send(await s.answerWebhookChallenge(deps, request.params.key, query));
    },
  );
  app.post(
    '/:key',
    {
      bodyLimit: 1_000_000,
      config: { public: true, rateLimit: { max: deps.config.RATE_LIMIT_WEBHOOKS, timeWindow: '1 minute' } },
      schema: {
        tags: ['Public'],
        summary: 'Where a service sends its events',
        security: [],
        params: formKey,
        response: { 200: z.object({}) },
      },
    },
    async (request) => {
      await s.receiveWebhook(deps, request.params.key, received(deps, request));
      return {};
    },
  );
}
