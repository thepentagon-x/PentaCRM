import { recordError } from '@pentacrm/application';
import { DomainError, SYSTEM_ACTOR, type ErrorCode } from '@pentacrm/domain';
import type { FastifyError } from 'fastify';
import { hasZodFastifySchemaValidationErrors, isResponseSerializationError } from 'fastify-type-provider-zod';
import type { App, AppDeps } from './http';

const STATUS: Record<ErrorCode, number> = {
  VALIDATION: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  DUPLICATE: 409,
  RATE_LIMITED: 429,
  UPSTREAM: 502,
};

/** Every failure has the same shape. Unexpected ones are logged, and the client gets only the request ID. */
export function addErrorHandling(app: App, deps: AppDeps): void {
  app.setErrorHandler((error: FastifyError | DomainError, request, reply) => {
    const send = (status: number, code: string, message: string, details?: Record<string, unknown>) =>
      reply
        .code(status)
        .type('application/json')
        .serializer(JSON.stringify)
        .send({ error: { code, message, ...(details ? { details } : {}), requestId: request.id } });

    /** Not awaited: the answer must not wait for a database that may be the problem. */
    const record = (message: string, reason: { name?: string; code?: string }) =>
      void recordError(
        { ...deps, actor: request.actor ?? SYSTEM_ACTOR, requestId: request.id, ip: request.ip },
        'request_failed',
        null,
        {
          message,
          // The pattern of the address, without IDs or search text.
          where: `${request.method} ${request.routeOptions.url ?? ''}`,
          ...(reason.name ? { name: reason.name } : {}),
          ...(reason.code ? { code: reason.code } : {}),
        },
      );

    // Form mistakes and the like are part of normal use. Strangers who are refused could fill the log.
    if (error instanceof DomainError && (error.code === 'UPSTREAM' || (error.code === 'FORBIDDEN' && request.actor)))
      record(error.message, { code: error.code });
    if (error instanceof DomainError) return send(STATUS[error.code], error.code, error.message, error.details);
    if (hasZodFastifySchemaValidationErrors(error)) {
      const fields: Record<string, string> = {};
      for (const issue of error.validation)
        fields[issue.instancePath.replace(/^\//, '').replaceAll('/', '.') || 'form'] ??= issue.message ?? 'Not valid';
      const first = Object.values(fields)[0];
      return send(400, 'VALIDATION', first ? `Check the form: ${first}` : 'Check the form', { fields });
    }
    if (isResponseSerializationError(error)) {
      // Paths only: the values may be personal data.
      const paths = error.cause.issues.map((i) => i.path.join('.')).slice(0, 5);
      request.log.error({ paths, route: request.routeOptions.url }, 'response did not match its contract');
      record('The answer did not have the expected shape', { name: 'ResponseSerializationError' });
      return send(500, 'INTERNAL', 'Something went wrong. Try again.');
    }
    const status = 'statusCode' in error ? (error.statusCode ?? 500) : 500;
    if (status === 429) return send(429, 'RATE_LIMITED', 'Too many requests. Wait a moment and try again.');
    if (status === 413) return send(413, 'VALIDATION', 'This file or request is too large');
    if (status >= 400 && status < 500) return send(status, 'VALIDATION', 'The request could not be read');
    // Database errors can quote values, so only the kind of error and where it happened are logged.
    request.log.error(
      {
        name: error.name,
        code: error.code,
        stack: error.stack
          ?.split('\n')
          .filter((l) => /^\s+at /.test(l))
          .slice(0, 8),
      },
      'unexpected error',
    );
    record('Something went wrong on our side', { name: error.name, code: error.code });
    return send(500, 'INTERNAL', 'Something went wrong. Try again.');
  });
  app.setNotFoundHandler((request, reply) =>
    reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Not found', requestId: request.id } }),
  );
}
