import { z } from 'zod';
export const QuotaKindSchema = z.enum(['requests', 'executions', 'tokens']);
export type QuotaKind = z.infer<typeof QuotaKindSchema>;
export const QuotaLimitsSchema = z
  .object({
    requests: z.number().int().min(0).max(1000000000).default(10000),
    executions: z.number().int().min(0).max(1000000000).default(100),
    tokens: z.number().int().min(0).max(1000000000).default(1000000),
  })
  .strict();
export interface QuotaExecutor {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    values?: unknown[]
  ): Promise<{ readonly rows: readonly T[] }>;
}
export interface QuotaStore {
  reserve(org: string, id: string, kind: QuotaKind, amount: number): Promise<void>;
  settle(org: string, id: string, actual: number): Promise<void>;
}
export class QuotaExceededError extends Error {
  constructor() {
    super('Daily organization quota exceeded');
  }
}
const schema = `
DO $schema$ BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('nexus-quota-schema'));
 CREATE TABLE IF NOT EXISTS organization_quota_counters(organization_id text NOT NULL,kind text NOT NULL,day date NOT NULL,used bigint NOT NULL DEFAULT 0,blocked boolean NOT NULL DEFAULT false,PRIMARY KEY(organization_id,kind,day));
 CREATE TABLE IF NOT EXISTS organization_quota_reservations(organization_id text NOT NULL,reservation_id text NOT NULL,kind text NOT NULL,day date NOT NULL,amount bigint NOT NULL,settled_amount bigint,PRIMARY KEY(organization_id,reservation_id));
END $schema$;
CREATE OR REPLACE FUNCTION nexus_reserve_quota(p_org text,p_id text,p_kind text,p_amount bigint,p_limit bigint) RETURNS void LANGUAGE plpgsql AS $reserve$
DECLARE v_day date:=(clock_timestamp() AT TIME ZONE 'UTC')::date;v_previous organization_quota_reservations%ROWTYPE;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext(p_org),hashtext(p_kind||v_day::text));
 SELECT * INTO v_previous FROM organization_quota_reservations WHERE organization_id=p_org AND reservation_id=p_id;
 IF FOUND THEN
  IF v_previous.kind<>p_kind OR v_previous.amount<>p_amount THEN RAISE EXCEPTION 'Quota reservation conflict'; END IF;
  RETURN;
 END IF;
 INSERT INTO organization_quota_counters(organization_id,kind,day) VALUES(p_org,p_kind,v_day) ON CONFLICT DO NOTHING;
 UPDATE organization_quota_counters SET used=used+p_amount WHERE organization_id=p_org AND kind=p_kind AND day=v_day AND NOT blocked AND used+p_amount<=p_limit;
 IF NOT FOUND THEN RAISE EXCEPTION 'Quota exceeded'; END IF;
 INSERT INTO organization_quota_reservations(organization_id,reservation_id,kind,day,amount) VALUES(p_org,p_id,p_kind,v_day,p_amount);
END $reserve$;
CREATE OR REPLACE FUNCTION nexus_settle_quota(p_org text,p_id text,p_actual bigint) RETURNS boolean LANGUAGE plpgsql AS $settle$
DECLARE v_previous organization_quota_reservations%ROWTYPE;v_overrun boolean;
BEGIN
 SELECT * INTO v_previous FROM organization_quota_reservations WHERE organization_id=p_org AND reservation_id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Quota reservation unavailable'; END IF;
 IF v_previous.settled_amount IS NOT NULL THEN
  IF v_previous.settled_amount<>p_actual THEN RAISE EXCEPTION 'Quota settlement conflict'; END IF;
  RETURN p_actual>v_previous.amount;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtext(p_org),hashtext(v_previous.kind||v_previous.day::text));
 v_overrun:=p_actual>v_previous.amount;
 UPDATE organization_quota_counters SET used=used+p_actual-v_previous.amount,blocked=blocked OR v_overrun WHERE organization_id=p_org AND kind=v_previous.kind AND day=v_previous.day;
 UPDATE organization_quota_reservations SET settled_amount=p_actual WHERE organization_id=p_org AND reservation_id=p_id;
 RETURN v_overrun;
END $settle$;`;
export class PostgresQuotaStore implements QuotaStore {
  private ready: Promise<void> | undefined;
  constructor(
    private readonly executor: QuotaExecutor,
    private readonly readLimits: () => unknown = () => ({})
  ) {}
  async initialize(): Promise<void> {
    this.ready ??= this.executor
      .query(schema)
      .then(() => undefined)
      .catch((error: unknown) => {
        this.ready = undefined;
        throw error;
      });
    await this.ready;
  }
  async reserve(org: string, id: string, kind: QuotaKind, amount: number): Promise<void> {
    await this.initialize();
    await this.reserveInTransaction(this.executor, org, id, kind, amount);
  }
  async reserveInTransaction(
    executor: QuotaExecutor,
    org: string,
    id: string,
    kind: QuotaKind,
    amount: number
  ): Promise<void> {
    z.string().min(1).max(200).parse(org);
    z.string().min(1).max(200).parse(id);
    QuotaKindSchema.parse(kind);
    z.number().int().min(1).max(1000000000).parse(amount);
    const limits = QuotaLimitsSchema.parse(this.readLimits());
    try {
      await executor.query('SELECT nexus_reserve_quota($1,$2,$3,$4,$5)', [
        org,
        id,
        kind,
        amount,
        limits[kind],
      ]);
    } catch (error) {
      if (error instanceof Error && error.message === 'Quota exceeded')
        throw new QuotaExceededError();
      throw error;
    }
  }
  async settle(org: string, id: string, actual: number): Promise<void> {
    z.number().int().min(0).max(1000000000).parse(actual);
    await this.initialize();
    const result = await this.executor.query<{ overrun: boolean }>(
      'SELECT nexus_settle_quota($1,$2,$3) AS overrun',
      [org, id, actual]
    );
    if (result.rows[0] === undefined) throw new Error('Quota settlement unavailable');
    if (result.rows[0].overrun === true)
      throw new Error('Quota reservation overrun; further calls blocked for this period');
  }
}
