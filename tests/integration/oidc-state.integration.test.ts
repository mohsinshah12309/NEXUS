import { randomUUID } from 'node:crypto';

import { Pool } from 'pg';
import { expect, it } from 'vitest';

import { PostgresOidcStateStore } from '../../apps/api/src/modules/auth/oidc-code.client';

it.runIf(process.env['NEXUS_LOCAL_POSTGRES_TEST'] === '1')(
  'consumes OIDC browser-bound state once across API replicas',
  async () => {
    const schema = `phase84_${randomUUID().replaceAll('-', '')}`;
    const connectionString = 'postgresql://postgres:postgres@127.0.0.1:5432/nexus_relational';
    const admin = new Pool({ connectionString });
    const pool = new Pool({ connectionString, options: `-c search_path=${schema}` });
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      const first = new PostgresOidcStateStore(pool),
        second = new PostgresOidcStateStore(pool);
      const now = Date.now();
      const state = {
        stateHash: 'state-hash',
        browserHash: 'browser-hash',
        nonceHash: 'nonce-hash',
        verifier: 'verifier',
        expiresAt: now + 300000,
      };
      await first.save(state);
      expect(await second.consume(state.stateHash, 'wrong-browser', now)).toBeUndefined();
      const attempts = await Promise.all(
        Array.from({ length: 20 }, (_, index) =>
          (index % 2 === 0 ? first : second).consume(state.stateHash, state.browserHash, now)
        )
      );
      expect(attempts.filter((entry) => entry !== undefined)).toEqual([state]);
      await first.save({ ...state, stateHash: 'expired', expiresAt: now - 1 });
      expect(await second.consume('expired', state.browserHash, now)).toBeUndefined();
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.end();
    }
  },
  30000
);
