import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger, redactUrl, serializeError } from './logger.js';

function capture() {
  const lines: string[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _enc, done) {
      lines.push(chunk.toString());
      done();
    },
  });
  return { lines, destination };
}

describe('logger', () => {
  it('redacts passwords, tokens and auth headers', () => {
    const { lines, destination } = capture();
    const log = createLogger({ level: 'info', instanceId: 'i1', destination });
    log.info(
      {
        body: { password: 'hunter2hunter2', token: 'eyJhbGciOi' },
        req: { headers: { authorization: 'Bearer eyJhbGciOi' } },
      },
      'signup',
    );
    const line = lines.join('');
    expect(line).not.toMatch(/hunter2|eyJhbGciOi/);
    expect(line).toMatch(/\[redacted\]/);
    expect(JSON.parse(line)).toMatchObject({ level: 'info', instanceId: 'i1', msg: 'signup' });
  });

  it('removes the token query parameter from URLs', () => {
    expect(redactUrl('/ws?matchId=demo&token=abc.def&since=4')).toBe(
      '/ws?matchId=demo&token=[redacted]&since=4',
    );
    expect(redactUrl('/ws?token=abc')).toBe('/ws?token=[redacted]');
    expect(redactUrl('/api/health')).toBe('/api/health');
  });

  it('keeps query parameters and Postgres details out of logged errors', () => {
    // Shaped like drizzle's DrizzleQueryError wrapping a pg DatabaseError.
    const cause = Object.assign(new Error('duplicate key value violates unique constraint'), {
      code: '23505',
      constraint: 'users_email_key',
      detail: 'Key (email)=(asha@example.com) already exists.',
    });
    const err = Object.assign(
      new Error(
        'Failed query: insert into "users" ("email", "password_hash") values ($1, $2)\nparams: asha@example.com,$2b$12$abcdefghijklmnopqrstuv',
        { cause },
      ),
      {
        query: 'insert into "users" ("email", "password_hash") values ($1, $2)',
        params: ['asha@example.com', '$2b$12$abc'],
      },
    );

    const { lines, destination } = capture();
    createLogger({ level: 'info', instanceId: 'i1', destination }).error(
      { err },
      'unhandled error',
    );
    const line = lines.join('');
    expect(line).not.toMatch(/asha@example\.com|\$2b\$/);
    const logged = JSON.parse(line).err;
    expect(logged.message).toMatch(/^Failed query: insert into "users".*\nparams: \[redacted\]$/s);
    expect(logged.stack).toMatch(/params: \[redacted\]\n\s+at /);
    expect(logged.cause).toMatchObject({ code: '23505', constraint: 'users_email_key' });
    expect(logged.cause).not.toHaveProperty('detail');
  });

  it('serializes non-errors without throwing', () => {
    expect(serializeError('boom')).toEqual({ message: 'boom' });
    expect(serializeError({ message: 'x' })).toMatchObject({ type: 'Object', message: 'x' });
  });
});
