import { ErrorEnvelope } from '@krikbuzz/shared';
import { Router } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApiApp } from '../../src/http/app.js';
import { AppError } from '../../src/http/errors.js';
import { inputOf, validate } from '../../src/http/validate.js';
import { healthRoutes } from '../../src/modules/health/routes.js';
import { createLogger } from '../../src/observability/logger.js';
import { createHttpServer, type RequestListener } from '../../src/server.js';

const Body = z.object({ name: z.string().min(1) });

/** Test-only routes that exercise validation and the error handler. */
function probeRoutes(): Router {
  const router = Router();
  router.post('/_probe', validate({ body: Body }), (_req, res) => {
    res.status(201).json({ received: inputOf<{ body: typeof Body }>(res).body });
  });
  router.get('/_boom', () => {
    throw new Error('secret detail that must not leak');
  });
  router.get('/_locked', () => {
    throw new AppError('OVER_LOCKED', 'Over 17 has already started.');
  });
  router.get('/_limited', () => {
    throw new AppError(
      'RATE_LIMITED',
      'Too many requests.',
      { retryAfter: 4 },
      { 'Retry-After': '4' },
    );
  });
  return router;
}

const app = createApiApp({
  logger: createLogger({ level: 'silent', instanceId: 'test' }),
  trustProxyHops: 0,
  routers: [healthRoutes(), probeRoutes()],
});

function expectEnvelope(body: unknown, code: string) {
  const parsed = ErrorEnvelope.safeParse(body);
  expect(parsed.success, JSON.stringify(body)).toBe(true);
  expect(parsed.data?.error.code).toBe(code);
}

describe('GET /api/health', () => {
  it('returns exactly {"status":"ok"}, byte for byte', async () => {
    const res = await request(app)
      .get('/api/health')
      .buffer(true)
      .parse((r, cb) => {
        let raw = '';
        r.setEncoding('utf8');
        r.on('data', (chunk: string) => (raw += chunk));
        r.on('end', () => cb(null, raw));
      });
    expect(res.status).toBe(200);
    expect(res.body).toBe('{"status":"ok"}');
    expect(res.headers['content-type']).toMatch(/^application\/json/);
  });

  it('ignores query strings', async () => {
    const res = await request(app).get('/api/health?x=1');
    expect(res.body).toEqual({ status: 'ok' });
  });
});

describe('error envelope', () => {
  it('unknown /api route → 404 NOT_FOUND', async () => {
    const res = await request(app).get('/api/nope');
    expect(res.status).toBe(404);
    expectEnvelope(res.body, 'NOT_FOUND');
  });

  it('malformed JSON → 400 VALIDATION_FAILED', async () => {
    const res = await request(app)
      .post('/api/_probe')
      .set('Content-Type', 'application/json')
      .send('{"name":');
    expect(res.status).toBe(400);
    expectEnvelope(res.body, 'VALIDATION_FAILED');
  });

  it('schema failure → 400 with details.fields', async () => {
    const res = await request(app).post('/api/_probe').send({ name: '' });
    expect(res.status).toBe(400);
    expectEnvelope(res.body, 'VALIDATION_FAILED');
    expect(res.body.error.details.fields).toHaveProperty('name');
  });

  it('valid body passes, unknown keys are stripped', async () => {
    const res = await request(app).post('/api/_probe').send({ name: 'Asha', role: 'admin' });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ received: { name: 'Asha' } });
  });

  it('non-JSON body → 415 UNSUPPORTED_MEDIA_TYPE', async () => {
    const res = await request(app)
      .post('/api/_probe')
      .set('Content-Type', 'text/plain')
      .send('name=Asha');
    expect(res.status).toBe(415);
    expectEnvelope(res.body, 'UNSUPPORTED_MEDIA_TYPE');
  });

  it('an empty request is not a non-JSON body: validation answers, not 415', async () => {
    const res = await request(app).post('/api/_probe').set('Content-Type', 'text/plain');
    expect(res.status).toBe(400);
    expectEnvelope(res.body, 'VALIDATION_FAILED');
  });

  it('body over 10 KB → 413 PAYLOAD_TOO_LARGE', async () => {
    const res = await request(app)
      .post('/api/_probe')
      .send({ name: 'x'.repeat(11 * 1024) });
    expect(res.status).toBe(413);
    expectEnvelope(res.body, 'PAYLOAD_TOO_LARGE');
  });

  it('AppError → its status and code', async () => {
    const res = await request(app).get('/api/_locked');
    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: { code: 'OVER_LOCKED', message: 'Over 17 has already started.' },
    });
  });

  it('AppError headers and details are sent', async () => {
    const res = await request(app).get('/api/_limited');
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBe('4');
    expect(res.body.error.details).toEqual({ retryAfter: 4 });
  });

  it('unexpected error → 500 INTERNAL without leaking the message or a stack', async () => {
    const res = await request(app).get('/api/_boom');
    expect(res.status).toBe(500);
    expectEnvelope(res.body, 'INTERNAL');
    expect(JSON.stringify(res.body)).not.toMatch(/secret detail|at .*\.ts/);
  });
});

describe('request id and headers', () => {
  it('generates an X-Request-Id', async () => {
    const res = await request(app).get('/api/health');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('echoes an incoming UUID and replaces anything else', async () => {
    const id = '0190d6f2-7c3a-7b4e-9f00-1234567890ab';
    expect(
      (await request(app).get('/api/health').set('X-Request-Id', id)).headers['x-request-id'],
    ).toBe(id);
    const other = await request(app).get('/api/health').set('X-Request-Id', 'not-a-uuid<script>');
    expect(other.headers['x-request-id']).not.toBe('not-a-uuid<script>');
  });

  it('sets security headers and hides the framework', async () => {
    const res = await request(app).get('/api/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});

describe('single http.Server', () => {
  // Stand-in for Next's handler: the routing, not Next, is under test here.
  const web: RequestListener = (req, res) => {
    const found = (req.url ?? '/').split('?')[0] === '/';
    res
      .writeHead(found ? 200 : 404, {
        'Content-Type': found ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8',
      })
      .end(found ? '<!doctype html><title>web</title>' : 'Not found');
  };
  const upgrades: string[] = [];
  const server = createHttpServer(app, web, (req, socket) => {
    upgrades.push(req.url ?? '');
    socket.destroy();
  });

  async function upgradeTo(path: string): Promise<void> {
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const { port } = server.address() as { port: number };
    const { request: httpRequest } = await import('node:http');
    await new Promise<void>((resolve) => {
      const req = httpRequest({
        port,
        path,
        headers: { Connection: 'Upgrade', Upgrade: 'websocket' },
      });
      req.on('error', () => resolve());
      req.on('close', () => resolve());
      req.end();
    });
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  it('sends WebSocket upgrades outside /ws and /api to the web handler', async () => {
    await upgradeTo('/_next/webpack-hmr');
    await upgradeTo('/ws?matchId=demo');
    await upgradeTo('/api/health');
    expect(upgrades).toEqual(['/_next/webpack-hmr']);
  });

  it('routes /api/* to Express', async () => {
    const res = await request(server).get('/api/health');
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('routes everything else to the web handler', async () => {
    const res = await request(server).get('/');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/html/);
  });

  it('does not treat /apix as an API path', async () => {
    const res = await request(server).get('/apix');
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/^text\/plain/);
  });
});
