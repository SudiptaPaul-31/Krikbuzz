import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './env.js';

const minimal = {
  NODE_ENV: 'development',
  PUBLIC_ORIGIN: 'http://localhost:3000',
  DATABASE_URL: 'postgres://app:pw@localhost:5432/krikbuzz',
  DATABASE_AI_RO_URL: 'postgres://ai:pw@localhost:5432/krikbuzz',
  DATABASE_LEADER_URL: 'postgres://app:pw@localhost:5432/krikbuzz',
  JWT_SECRET: 'a'.repeat(48),
};

describe('loadConfig', () => {
  it('applies documented defaults', () => {
    const { env } = loadConfig(minimal);
    expect(env.PORT).toBe(3000);
    expect(env.SIGNUP_RATE_LIMIT).toBe(30);
    expect(env.BALL_INTERVAL_MS).toBe(2500);
    expect(env.JWT_TTL_SECONDS).toBe(86_400);
    expect(env.AI_ENABLED).toBe(true);
    expect(env.AI_MODEL_COMMENTATOR).toBe('claude-opus-5-5');
    expect(env.LOG_LEVEL).toBe('info');
  });

  it('treats empty strings as unset', () => {
    const config = loadConfig({
      ...minimal,
      REDIS_URL: '',
      ANTHROPIC_API_KEY: '',
      VAPID_PUBLIC_KEY: '',
    });
    expect(config.env.REDIS_URL).toBeUndefined();
    expect(config.pushEnabled).toBe(false);
  });

  it('normalises ADMIN_EMAILS', () => {
    const { env } = loadConfig({
      ...minimal,
      ADMIN_EMAILS: ' Admin@Example.com, ,ops@example.com',
    });
    expect([...env.ADMIN_EMAILS]).toEqual(['admin@example.com', 'ops@example.com']);
  });

  it('rejects a short JWT secret and lists every problem by name only', () => {
    let caught: unknown;
    try {
      loadConfig({ ...minimal, JWT_SECRET: 'short-secret-value', BALL_INTERVAL_MS: '500' });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ConfigError);
    const message = (caught as ConfigError).message;
    expect(message).toMatch(/JWT_SECRET/);
    expect(message).toMatch(/BALL_INTERVAL_MS/);
    expect(message).not.toMatch(/short-secret-value/);
  });

  it('requires REDIS_URL in production', () => {
    expect(() => loadConfig({ ...minimal, NODE_ENV: 'production' })).toThrow(/REDIS_URL/);
    expect(() =>
      loadConfig({ ...minimal, NODE_ENV: 'production', REDIS_URL: 'redis://localhost:6379' }),
    ).not.toThrow();
  });

  it('requires both VAPID keys or neither', () => {
    expect(() => loadConfig({ ...minimal, VAPID_PUBLIC_KEY: 'pub' })).toThrow(/VAPID/);
    expect(
      loadConfig({ ...minimal, VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv' }).pushEnabled,
    ).toBe(true);
  });
});
