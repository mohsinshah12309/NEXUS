import { randomUUID } from 'node:crypto';

import { Pool } from 'pg';
import { expect, it } from 'vitest';

import { PostgresOidcSessionStore } from '../../apps/api/src/modules/auth/oidc-session.store';

it.runIf(process.env['NEXUS_LOCAL_POSTGRES_TEST'] === '1')(
  'shares session expiry and logout across API replicas',
  async () => {
    const schema = `phase85_${randomUUID().replaceAll('-', '')}`;
    const connectionString = 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational';
    const admin = new Pool({ connectionString });
    const pool = new Pool({ connectionString, options: `-c search_path=${schema}` });
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      const first = new PostgresOidcSessionStore(pool),
        second = new PostgresOidcSessionStore(pool),
        now = Date.now();
      const session = {
        tokenHash: 'fixture-hash',
        issuer: 'https://id.example.test',
        subject: 'subject',
        userId: randomUUID(),
        organizationId: randomUUID(),
        expiresAt: now + 3600000,
      };
      await first.save(session);
      expect(await second.find(session.tokenHash, now)).toEqual(session);
      expect(await second.find('unknown', now)).toBeUndefined();
      expect(await second.find(session.tokenHash, session.expiresAt)).toBeUndefined();
      await second.revoke(session.tokenHash);
      expect(await first.find(session.tokenHash, now)).toBeUndefined();
      await first.revoke(session.tokenHash);
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    }
  },
  30000
);
