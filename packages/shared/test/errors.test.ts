import { describe, expect, it } from 'vitest';
import { ERROR_HTTP_STATUS, ErrorCode, ErrorEnvelope, errorEnvelope } from '../src/index.js';

describe('error envelope', () => {
  it('round-trips the API §2.3 example through JSON', () => {
    const sent = errorEnvelope('OVER_LOCKED', 'Over 17 has already started.', {});
    const received = ErrorEnvelope.parse(JSON.parse(JSON.stringify(sent)));
    expect(received).toEqual({
      error: { code: 'OVER_LOCKED', message: 'Over 17 has already started.', details: {} },
    });
  });

  it('omits details when there are none', () => {
    const body = errorEnvelope('UNAUTHORIZED', 'Sign in to continue.');
    expect(Object.keys(body.error)).toEqual(['code', 'message']);
    expect(ErrorEnvelope.safeParse(body).success).toBe(true);
  });

  it('keeps structured details', () => {
    const body = errorEnvelope('RATE_LIMITED', 'Too many messages.', { retryAfter: 4 });
    expect(ErrorEnvelope.parse(body).error.details).toEqual({ retryAfter: 4 });
  });

  it.each([
    ['an unknown code', { error: { code: 'TEAPOT', message: 'x' } }],
    ['an extra top-level key', { error: { code: 'INTERNAL', message: 'x' }, stack: 'at …' }],
    ['an extra error key', { error: { code: 'INTERNAL', message: 'x', status: 500 } }],
    ['an empty message', { error: { code: 'INTERNAL', message: '' } }],
    ['a missing error object', { code: 'INTERNAL', message: 'x' }],
  ])('rejects %s', (_label, body) => {
    expect(ErrorEnvelope.safeParse(body).success).toBe(false);
  });
});

describe('error codes', () => {
  // The closed list from API.md §6, with its HTTP status.
  const apiTable: Record<string, number> = {
    VALIDATION_FAILED: 400,
    UNAUTHORIZED: 401,
    INVALID_CREDENTIALS: 401,
    TWO_FACTOR_REQUIRED: 401,
    INVALID_TWO_FACTOR_CODE: 401,
    FORBIDDEN: 403,
    NOT_FOUND: 404,
    MATCH_NOT_FOUND: 404,
    SUMMARY_NOT_READY: 404,
    PUSH_DISABLED: 404,
    EMAIL_TAKEN: 409,
    PREDICTION_EXISTS: 409,
    OVER_LOCKED: 409,
    FORECAST_CLOSED: 409,
    PAYLOAD_TOO_LARGE: 413,
    UNSUPPORTED_MEDIA_TYPE: 415,
    MESSAGE_BLOCKED: 422,
    RATE_LIMITED: 429,
    INTERNAL: 500,
    SERVICE_UNAVAILABLE: 503,
    SIMULATOR_UNAVAILABLE: 503,
    AI_UNAVAILABLE: 503,
  };

  it('matches API §6 exactly (22 codes, same statuses)', () => {
    expect(ERROR_HTTP_STATUS).toEqual(apiTable);
    expect(ErrorCode.options).toHaveLength(22);
  });

  it('only uses 4xx and 5xx statuses', () => {
    for (const status of Object.values(ERROR_HTTP_STATUS)) {
      expect(status).toBeGreaterThanOrEqual(400);
      expect(status).toBeLessThan(600);
    }
  });
});
