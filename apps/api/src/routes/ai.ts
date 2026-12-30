import * as s from '@pentacrm/application';
import * as c from '@pentacrm/contracts';
import { DomainError } from '@pentacrm/domain';
import { Readable } from 'node:stream';
import { contextOf, router, type App, type AppDeps } from '../http';
import { limitAttempts } from '../security';

export function aiRoutes(app: App, deps: AppDeps): void {
  const route = router(app, deps, 'AI');
  // For each person and all AI buttons together: a whole office shares one address, and every answer costs money.
  app.addHook('preHandler', async (request) => {
    if (request.routeOptions.config.asksAi && request.actor?.userId)
      await limitAttempts(
        deps,
        `ai:${request.actor.userId}`,
        deps.config.RATE_LIMIT_AI,
        60,
        'You asked the AI very often. Wait a minute and try again.',
      );
  });
  const config = { asksAi: true };

  route('GET /ai/status', {
    summary: 'Whether the AI is on, and a problem to show',
    returns: c.aiStatus,
    run: (ctx) => s.getAiStatus(ctx),
  });
  route('GET /ai/settings', {
    summary: 'AI settings, and what was used this month',
    returns: c.aiSettings,
    run: (ctx) => s.getAiSettings(ctx),
  });
  route('PATCH /ai/settings', {
    summary: 'Change the AI settings',
    body: c.aiSettingsPatch,
    returns: c.aiSettings,
    run: (ctx, { body }) => s.updateAiSettings(ctx, body),
  });
  route('POST /ai/check', {
    summary: 'Ask Claude something small, to see whether the key and the account work',
    returns: c.ok,
    config,
    run: async (ctx) => {
      await s.checkClaude(ctx);
      return { ok: true as const };
    },
  });

  app.post(
    '/ai/chat',
    {
      schema: {
        tags: ['AI'],
        summary: 'Ask a question. The answer arrives as lines of JSON while it is made.',
        body: c.chatInput,
      },
      config,
    },
    async (request, reply) => {
      const left = new AbortController();
      reply.raw.once('close', () => left.abort());
      const events = s.askChat(contextOf(deps, request), request.body, left.signal);
      // A refusal comes before the first event, and is then an ordinary error answer.
      const first = await events.next();
      const lines = async function* () {
        const line = (event: c.ChatEvent) => `${JSON.stringify(event)}\n`;
        try {
          if (!first.done) yield line(first.value);
          for await (const event of events) yield line(event);
        } catch (error) {
          if (left.signal.aborted) return;
          // The kind of error only. Its text could quote the question.
          if (!(error instanceof DomainError))
            request.log.error({ name: error instanceof Error ? error.name : 'unknown' }, 'the AI answer stopped');
          const { title, message } = error instanceof DomainError ? (error.details ?? {}) : {};
          yield line({
            type: 'error',
            title: typeof title === 'string' ? title : 'The answer stopped',
            message:
              typeof message === 'string'
                ? message
                : error instanceof DomainError
                  ? error.message
                  : 'Something went wrong on our side. Try again.',
          });
        }
      };
      return (
        reply
          .type('application/x-ndjson; charset=utf-8')
          // Proxies must pass every line on at once, not collect or compress them.
          .header('cache-control', 'no-store, no-transform')
          .header('x-accel-buffering', 'no')
          .send(Readable.from(lines()))
      );
    },
  );
  route('POST /ai/confirm', {
    summary: 'Do what the assistant proposed',
    body: c.confirmInput,
    returns: c.confirmResult,
    run: (ctx, { body }) => s.confirmProposal(ctx, body.token),
  });
  route('POST /ai/summary', {
    summary: 'Summarise a lead or deal',
    body: c.summaryInput,
    returns: c.aiText,
    config,
    run: (ctx, { body }) => s.summarise(ctx, body),
  });
  route('POST /ai/draft', {
    summary: 'Write a draft for a person to change and send. Nothing is sent.',
    body: c.draftInput,
    returns: c.aiText,
    config,
    run: (ctx, { body }) => s.draftMessage(ctx, body),
  });
  route('POST /ai/leads/:id/sort', {
    summary: 'Label a lead as hot, normal, low or spam',
    params: c.idParams,
    returns: c.sortResult,
    config,
    run: (ctx, { params }) => s.sortLead(ctx, params.id),
  });
  route('POST /ai/leads/:id/details', {
    summary: 'Suggest values for empty fields from what the customer wrote',
    params: c.idParams,
    returns: c.detailSuggestions,
    config,
    run: (ctx, { params }) => s.suggestDetails(ctx, params.id),
  });
  route('POST /ai/briefing', {
    summary: "Today's plan for the person who asks. Made once a day.",
    body: c.briefingInput,
    returns: c.briefing,
    config,
    run: (ctx, { body }) => s.getBriefing(ctx, body.isRefresh),
  });
  route('POST /ai/automation', {
    summary: 'Turn a description into an automation for the editor. Nothing is saved.',
    body: c.describeInput,
    returns: c.describedAutomation,
    config,
    run: (ctx, { body }) => s.describeAutomation(ctx, body.description),
  });
}
