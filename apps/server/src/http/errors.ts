// AppError and the final error handler (API.md §2.3, §6; ARCHITECTURE.md §12.1).
import { ERROR_HTTP_STATUS, errorEnvelope, type ErrorCode } from '@krikbuzz/shared';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';

export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
    readonly headers?: Record<string, string>,
  ) {
    super(message);
    this.name = 'AppError';
  }

  get status(): number {
    return ERROR_HTTP_STATUS[this.code];
  }
}

/** `details.fields` for 400 VALIDATION_FAILED: dotted path → first message for that path. */
export function zodFieldErrors(error: ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.join('.') : '_';
    fields[key] ??= issue.message;
  }
  return fields;
}

/** Unknown `/api/*` route → 404 NOT_FOUND in the envelope. */
export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new AppError('NOT_FOUND', 'No such route.'));
};

interface BodyParserError {
  type?: string;
  status?: number;
}

function fromBodyParser(err: unknown): AppError | undefined {
  if (typeof err !== 'object' || err === null || !('type' in err)) return undefined;
  const { type } = err as BodyParserError;
  if (type === 'entity.too.large')
    return new AppError('PAYLOAD_TOO_LARGE', 'Request body is too large (max 10 KB).');
  if (type === 'entity.parse.failed')
    return new AppError('VALIDATION_FAILED', 'Request body is not valid JSON.', {
      fields: { _: 'Malformed JSON.' },
    });
  if (type === 'encoding.unsupported' || type === 'charset.unsupported')
    return new AppError('UNSUPPORTED_MEDIA_TYPE', 'Request body must be UTF-8 JSON.');
  return undefined;
}

/**
 * Last middleware. AppError → its status; ZodError → 400; body-parser errors → 400/413/415;
 * anything else → 500 INTERNAL with a generic message (details only in logs, under the request id).
 */
export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, _next) => {
  let appError: AppError;
  if (err instanceof AppError) {
    appError = err;
  } else if (err instanceof ZodError) {
    appError = new AppError('VALIDATION_FAILED', 'Request is invalid.', {
      fields: zodFieldErrors(err),
    });
  } else {
    appError =
      fromBodyParser(err) ??
      new AppError('INTERNAL', 'Something went wrong. Quote the request id if you report it.');
  }

  if (appError.code === 'INTERNAL') {
    req.log.error({ err }, 'unhandled error');
  } else if (appError.status >= 500) {
    req.log.warn({ code: appError.code }, appError.message);
  }

  if (res.headersSent) {
    res.end();
    return;
  }
  if (appError.headers) res.set(appError.headers);
  res
    .status(appError.status)
    .json(errorEnvelope(appError.code, appError.message, appError.details));
};
