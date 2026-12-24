// Request validation with the shared zod schemas (API.md §2.1). Routes read `res.locals.input`.
import type { RequestHandler } from 'express';
import type { z } from 'zod';
import { AppError, zodFieldErrors } from './errors.js';

interface Schemas {
  params?: z.ZodType;
  query?: z.ZodType;
  body?: z.ZodType;
}

export interface ValidatedInput<S extends Schemas> {
  params: S['params'] extends z.ZodType ? z.output<S['params']> : undefined;
  query: S['query'] extends z.ZodType ? z.output<S['query']> : undefined;
  body: S['body'] extends z.ZodType ? z.output<S['body']> : undefined;
}

/**
 * Parses params, query and body; on failure → 400 VALIDATION_FAILED with `details.fields`.
 * Body schemas should use `.strip()` (zod's default for objects) so unknown keys such as `role`
 * are dropped rather than applied.
 */
export function validate<S extends Schemas>(schemas: S): RequestHandler {
  return (req, res, next) => {
    const input: Record<string, unknown> = {};
    const fields: Record<string, string> = {};
    for (const part of ['params', 'query', 'body'] as const) {
      const schema = schemas[part];
      if (!schema) continue;
      const result = schema.safeParse(req[part] ?? {});
      if (result.success) {
        input[part] = result.data;
      } else {
        for (const [path, message] of Object.entries(zodFieldErrors(result.error))) {
          fields[part === 'body' ? path : `${part}.${path}`] ??= message;
        }
      }
    }
    if (Object.keys(fields).length > 0) {
      next(new AppError('VALIDATION_FAILED', 'Request is invalid.', { fields }));
      return;
    }
    res.locals.input = input;
    next();
  };
}

/** Typed access to what `validate` stored. */
export function inputOf<S extends Schemas>(res: {
  locals: Record<string, unknown>;
}): ValidatedInput<S> {
  return res.locals.input as ValidatedInput<S>;
}

/**
 * POST/PUT/PATCH/DELETE with a body that is not JSON → 415 (API.md §2.1). An empty request
 * (`Content-Length: 0`, as browsers send for a bodiless POST such as logout-all) has no body to judge.
 */
export const requireJsonBody: RequestHandler = (req, _res, next) => {
  if (
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) &&
    req.headers['content-length'] !== '0' &&
    req.is('application/json') === false
  ) {
    next(
      new AppError(
        'UNSUPPORTED_MEDIA_TYPE',
        'Request body must be JSON (Content-Type: application/json).',
      ),
    );
    return;
  }
  next();
};
