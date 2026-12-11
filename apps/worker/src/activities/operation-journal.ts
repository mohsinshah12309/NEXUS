import { createHash, randomUUID } from 'node:crypto';

import type { ExecutionStepHistoryRecord, PostgresQueryExecutor } from './execution-history';

export interface OperationIdentity {
  readonly organizationId: string;
  readonly executionId: string;
  readonly idempotencyKey: string;
  readonly fingerprint: string;
}
export type OperationClaim =
  | { readonly state: 'acquired'; readonly owner: string }
  | { readonly state: 'in_doubt' }
  | { readonly state: 'completed'; readonly record: ExecutionStepHistoryRecord };
export interface OperationJournal {
  claim(identity: OperationIdentity): Promise<OperationClaim>;
  complete(
    identity: OperationIdentity,
    owner: string,
    record: ExecutionStepHistoryRecord
  ): Promise<void>;
}

export function fingerprintOperation(input: unknown): string {
  const encoded = JSON.stringify(input, (_key: string, value: unknown): unknown => {
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      return Object.fromEntries(
        Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      );
    }
    return value;
  });
  if (encoded === undefined) throw new Error('Operation input must be JSON serializable');
  return createHash('sha256').update(encoded).digest('hex');
}

function key(identity: OperationIdentity): string {
  return JSON.stringify([identity.organizationId, identity.executionId, identity.idempotencyKey]);
}
function checkFingerprint(actual: string, expected: string): void {
  if (actual !== expected) throw new Error('Idempotency key reused with different operation input');
}

export class InMemoryOperationJournal implements OperationJournal {
  private readonly entries = new Map<
    string,
    {
      fingerprint: string;
      owner: string;
      record?: ExecutionStepHistoryRecord;
    }
  >();
  async claim(identity: OperationIdentity): Promise<OperationClaim> {
    const entry = this.entries.get(key(identity));
    if (entry !== undefined) {
      checkFingerprint(entry.fingerprint, identity.fingerprint);
      return entry.record === undefined
        ? { state: 'in_doubt' }
        : { state: 'completed', record: structuredClone(entry.record) };
    }
    const owner = randomUUID();
    this.entries.set(key(identity), { fingerprint: identity.fingerprint, owner });
    return { state: 'acquired', owner };
  }
  async complete(
    identity: OperationIdentity,
    owner: string,
    record: ExecutionStepHistoryRecord
  ): Promise<void> {
    const entry = this.entries.get(key(identity));
    if (entry === undefined || entry.owner !== owner || entry.record !== undefined) {
      throw new Error('Operation owner lost or operation already completed');
    }
    checkFingerprint(entry.fingerprint, identity.fingerprint);
    entry.record = structuredClone(record);
  }
}

export class PostgresOperationJournal implements OperationJournal {
  private ready: Promise<void> | undefined;
  constructor(private readonly executor: PostgresQueryExecutor) {}

  private async initialize(): Promise<void> {
    this.ready ??= this.executor
      .query(
        `CREATE TABLE IF NOT EXISTS worker_operation_journal (
      organization_id TEXT NOT NULL, execution_id TEXT NOT NULL, idempotency_key TEXT NOT NULL,
      fingerprint TEXT NOT NULL, owner TEXT NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('claimed', 'completed')),
      result JSONB, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), completed_at TIMESTAMPTZ,
      PRIMARY KEY (organization_id, execution_id, idempotency_key)
    )`
      )
      .then(() => undefined)
      .catch((error: unknown) => {
        this.ready = undefined;
        throw error;
      });
    await this.ready;
  }

  async claim(identity: OperationIdentity): Promise<OperationClaim> {
    await this.initialize();
    const owner = randomUUID();
    const args = [identity.organizationId, identity.executionId, identity.idempotencyKey];
    const inserted = await this.executor.query(
      `INSERT INTO worker_operation_journal
      (organization_id, execution_id, idempotency_key, fingerprint, owner, state)
      VALUES ($1, $2, $3, $4, $5, 'claimed') ON CONFLICT DO NOTHING RETURNING owner`,
      [...args, identity.fingerprint, owner]
    );
    if (inserted.rows.length > 0) return { state: 'acquired', owner };
    const existing = await this.executor.query<{
      fingerprint: string;
      state: string;
      result: ExecutionStepHistoryRecord | null;
    }>(
      `SELECT fingerprint, state, result FROM worker_operation_journal
      WHERE organization_id = $1 AND execution_id = $2 AND idempotency_key = $3`,
      args
    );
    const row = existing.rows[0];
    if (row === undefined) throw new Error('Operation journal record disappeared');
    checkFingerprint(row.fingerprint, identity.fingerprint);
    return row.state === 'completed' && row.result !== null
      ? { state: 'completed', record: row.result }
      : { state: 'in_doubt' };
  }

  async complete(
    identity: OperationIdentity,
    owner: string,
    record: ExecutionStepHistoryRecord
  ): Promise<void> {
    await this.initialize();
    const updated = await this.executor.query(
      `UPDATE worker_operation_journal
      SET state = 'completed', result = $6::jsonb, completed_at = now()
      WHERE organization_id = $1 AND execution_id = $2 AND idempotency_key = $3
      AND fingerprint = $4 AND owner = $5 AND state = 'claimed' RETURNING owner`,
      [
        identity.organizationId,
        identity.executionId,
        identity.idempotencyKey,
        identity.fingerprint,
        owner,
        JSON.stringify(record),
      ]
    );
    if (updated.rows.length !== 1)
      throw new Error('Operation owner lost or operation already completed');
  }
}
