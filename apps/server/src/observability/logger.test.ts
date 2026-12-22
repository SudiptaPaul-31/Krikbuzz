import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger, redactUrl } from './logger.js';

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
});
