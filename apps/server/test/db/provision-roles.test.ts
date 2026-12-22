// The production release step that creates and updates login roles (src/db/roles.ts). Uses
// throwaway role names so the shared local roles and their passwords are never touched.
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { ConfigError, loadRolesConfig } from '../../src/config/env.js';
import { appRoles, provisionRoles, type RoleSpec } from '../../src/db/roles.js';
import { ADMIN_URL, hasTestDatabase, SKIP_REASON } from './harness.js';

const suffix = randomBytes(4).toString('hex');
const pw = () => randomBytes(24).toString('hex');

describe.skipIf(!hasTestDatabase)(`provisionRoles (${SKIP_REASON})`, () => {
  const names = [`kb_test_app_${suffix}`, `kb_test_ro_${suffix}`];
  const specs = (app: string, ro: string): RoleSpec[] =>
    appRoles({ app, aiRo: ro }).map((r, i) => ({ ...r, name: names[i]! }));

  const admin = async <T>(fn: (c: pg.Client) => Promise<T>): Promise<T> => {
    const c = new pg.Client({ connectionString: ADMIN_URL });
    await c.connect();
    try {
      return await fn(c);
    } finally {
      await c.end();
    }
  };
  const canLogin = async (user: string, password: string) => {
    const u = new URL(ADMIN_URL!);
    u.username = user;
    u.password = password;
    const c = new pg.Client({ connectionString: u.toString() });
    try {
      await c.connect();
      return true;
    } catch {
      return false;
    } finally {
      await c.end().catch(() => undefined);
    }
  };

  afterAll(async () => {
    await admin(async (c) => {
      for (const n of names) await c.query(`DROP ROLE IF EXISTS ${c.escapeIdentifier(n)}`);
    });
  });

  it('creates missing roles with their settings, then reports nothing new', async () => {
    const [a, r] = [pw(), pw()];
    expect(await provisionRoles(ADMIN_URL!, specs(a, r))).toEqual(names);
    expect(await provisionRoles(ADMIN_URL!, specs(a, r))).toEqual([]);
    expect(await canLogin(names[0]!, a)).toBe(true);

    const settings = await admin((c) =>
      c.query<{ rolname: string; rolconfig: string[] }>(
        'SELECT rolname, rolconfig FROM pg_roles WHERE rolname = ANY($1) ORDER BY rolname',
        [names],
      ),
    );
    const byName = Object.fromEntries(settings.rows.map((row) => [row.rolname, row.rolconfig]));
    expect(byName[names[0]!]).toEqual(
      expect.arrayContaining(['statement_timeout=5s', 'lock_timeout=2s']),
    );
    expect(byName[names[1]!]).toEqual(expect.arrayContaining(['default_transaction_read_only=on']));
  });

  it('rotates a password: the stored hash changes and the new password logs in', async () => {
    // Compare stored hashes, not failed logins: local throwaway clusters often use trust auth.
    const hash = () =>
      admin(async (c) => {
        const res = await c.query<{ rolpassword: string }>(
          'SELECT rolpassword FROM pg_authid WHERE rolname = $1',
          [names[0]],
        );
        return res.rows[0]?.rolpassword;
      });
    const newPw = pw();
    await provisionRoles(ADMIN_URL!, specs(pw(), pw()));
    const before = await hash();
    await provisionRoles(ADMIN_URL!, specs(newPw, pw()));
    const after = await hash();
    expect(before).toMatch(/^SCRAM-SHA-256\$/);
    expect(after).not.toBe(before);
    expect(await canLogin(names[0]!, newPw)).toBe(true);
  });

  it('quotes passwords safely', async () => {
    const tricky = `${pw()}'; DROP ROLE postgres; --`;
    await provisionRoles(ADMIN_URL!, specs(tricky, pw()));
    expect(await canLogin(names[0]!, tricky)).toBe(true);
  });
});

describe('loadRolesConfig', () => {
  const url = 'postgres://owner:secret@localhost:5432/krikbuzz';

  it('returns null when neither password is set (local development)', () => {
    expect(loadRolesConfig({ DATABASE_MIGRATE_URL: url, APP_DB_PASSWORD: '' })).toBeNull();
  });

  it('refuses one password without the other, and short passwords', () => {
    expect(() => loadRolesConfig({ DATABASE_MIGRATE_URL: url, APP_DB_PASSWORD: pw() })).toThrow(
      ConfigError,
    );
    expect(() =>
      loadRolesConfig({
        DATABASE_MIGRATE_URL: url,
        APP_DB_PASSWORD: 'short',
        AI_RO_DB_PASSWORD: pw(),
      }),
    ).toThrow(/at least 24/);
  });
});
