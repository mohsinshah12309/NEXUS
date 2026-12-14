import { createHash, randomUUID } from 'node:crypto';

import { z } from 'zod';

import {
  completeWithTokenTracking,
  type LLMProvider,
  type LLMCompletionResponse,
  type TokenUsage,
  type LLMVersionManifest,
} from '@nexus/ai-core';
import { Observability } from '@nexus/observability';
import type { QuotaStore } from '@nexus/shared';

import type { PostgresQueryExecutor } from './execution-history';

const RateSchema = z
  .object({
    provider: z.string().min(1),
    model: z.string().min(1),
    version: z.string().min(1),
    inputUsdPerMillion: z.number().finite().min(0).max(1000000),
    outputUsdPerMillion: z.number().finite().min(0).max(1000000),
  })
  .strict();
type Price = z.infer<typeof RateSchema>;
export interface UsageReservation {
  readonly versions?: LLMVersionManifest | undefined;
  readonly id: string;
  readonly organizationId: string;
  readonly executionId: string;
  readonly provider: string;
  readonly requestedModel: string;
}
export interface UsageRecord extends UsageReservation {
  readonly model: string;
  readonly usage: TokenUsage;
  readonly usageSource: 'provider' | 'estimated' | 'unknown';
  readonly price: Price | null;
  readonly costUsd: number | null;
}
export interface UsageTotals {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number;
  readonly pendingCalls: number;
  readonly estimatedCalls: number;
  readonly unpricedCalls: number;
}
export interface UsageLedger {
  reserve(record: UsageReservation): Promise<void>;
  complete(record: UsageRecord): Promise<void>;
  totals(organizationId: string, executionId: string): Promise<UsageTotals>;
}
function fingerprint(record: UsageRecord): string {
  return createHash('sha256').update(JSON.stringify(record)).digest('hex');
}
export class InMemoryUsageLedger implements UsageLedger {
  readonly entries = new Map<string, UsageReservation | UsageRecord>();
  async reserve(record: UsageReservation): Promise<void> {
    if (this.entries.has(record.id)) throw new Error('Duplicate usage reservation');
    this.entries.set(record.id, structuredClone(record));
  }
  async complete(record: UsageRecord): Promise<void> {
    const previous = this.entries.get(record.id);
    if (
      previous === undefined ||
      previous.organizationId !== record.organizationId ||
      previous.executionId !== record.executionId ||
      JSON.stringify(previous.versions ?? null) !== JSON.stringify(record.versions ?? null) ||
      ('usage' in previous && fingerprint(previous) !== fingerprint(record))
    )
      throw new Error('Usage binding conflict');
    this.entries.set(record.id, structuredClone(record));
  }
  async totals(organizationId: string, executionId: string): Promise<UsageTotals> {
    let estimatedCalls = 0;
    let inputTokens = 0,
      outputTokens = 0,
      costUsd = 0,
      pendingCalls = 0,
      unpricedCalls = 0;
    for (const record of this.entries.values()) {
      if (record.organizationId !== organizationId || record.executionId !== executionId) continue;
      if (!('usage' in record)) {
        pendingCalls += 1;
        continue;
      }
      if (record.usageSource !== 'provider') estimatedCalls += 1;
      inputTokens += record.usage.inputTokens;
      outputTokens += record.usage.outputTokens;
      if (record.costUsd === null) unpricedCalls += 1;
      else costUsd += record.costUsd;
    }
    return { inputTokens, outputTokens, costUsd, pendingCalls, unpricedCalls, estimatedCalls };
  }
}
export class PostgresUsageLedger implements UsageLedger {
  private initialized: Promise<void> | undefined;
  constructor(private readonly executor: PostgresQueryExecutor) {}
  private async initialize(): Promise<void> {
    this.initialized ??= this.executor
      .query(
        `CREATE TABLE IF NOT EXISTS worker_llm_usage (
      id uuid PRIMARY KEY, organization_id text NOT NULL, execution_id text NOT NULL,
      reservation jsonb NOT NULL, record jsonb, fingerprint text, created_at timestamptz NOT NULL DEFAULT now())`
      )
      .then(() => undefined)
      .catch((error: unknown) => {
        this.initialized = undefined;
        throw error;
      });
    return this.initialized;
  }
  async reserve(record: UsageReservation): Promise<void> {
    await this.initialize();
    await this.executor.query(
      'INSERT INTO worker_llm_usage (id,organization_id,execution_id,reservation) VALUES ($1,$2,$3,$4::jsonb)',
      [record.id, record.organizationId, record.executionId, JSON.stringify(record)]
    );
  }
  async complete(record: UsageRecord): Promise<void> {
    await this.initialize();
    const result = await this.executor.query(
      `UPDATE worker_llm_usage SET record=$4::jsonb,fingerprint=$5 WHERE id=$1 AND organization_id=$2 AND execution_id=$3 AND (fingerprint IS NULL OR fingerprint=$5) AND (reservation->'versions') IS NOT DISTINCT FROM ($4::jsonb->'versions') RETURNING id`,
      [
        record.id,
        record.organizationId,
        record.executionId,
        JSON.stringify(record),
        fingerprint(record),
      ]
    );
    if (result.rows.length !== 1) throw new Error('Usage binding conflict');
  }
  async totals(organizationId: string, executionId: string): Promise<UsageTotals> {
    await this.initialize();
    const result = await this.executor.query<{
      estimated_calls: string;
      input_tokens: string;
      output_tokens: string;
      cost_usd: string;
      pending_calls: string;
      unpriced_calls: string;
    }>(
      `SELECT COALESCE(SUM((record->'usage'->>'inputTokens')::bigint),0)::text AS input_tokens,
      COALESCE(SUM((record->'usage'->>'outputTokens')::bigint),0)::text AS output_tokens,
      COALESCE(SUM((record->>'costUsd')::numeric),0)::text AS cost_usd,
      COUNT(*) FILTER (WHERE record IS NULL)::text AS pending_calls,
      COUNT(*) FILTER (WHERE record IS NOT NULL AND record->>'costUsd' IS NULL)::text AS unpriced_calls,
      COUNT(*) FILTER (WHERE record IS NOT NULL AND record->>'usageSource' IS DISTINCT FROM 'provider')::text AS estimated_calls
      FROM worker_llm_usage WHERE organization_id=$1 AND execution_id=$2`,
      [organizationId, executionId]
    );
    const row = result.rows[0];
    return {
      estimatedCalls: Number(row?.estimated_calls ?? 0),
      inputTokens: Number(row?.input_tokens ?? 0),
      outputTokens: Number(row?.output_tokens ?? 0),
      costUsd: Number(row?.cost_usd ?? 0),
      pendingCalls: Number(row?.pending_calls ?? 0),
      unpricedCalls: Number(row?.unpriced_calls ?? 0),
    };
  }
}
export function createMeteredProvider(
  provider: LLMProvider,
  ledger: UsageLedger,
  rawPrices = '[]',
  quota?: QuotaStore
): LLMProvider {
  const prices = z.array(RateSchema).parse(JSON.parse(rawPrices));
  const keys = prices.map((price) => JSON.stringify([price.provider, price.model]));
  if (new Set(keys).size !== keys.length) throw new Error('Duplicate model price');
  const observability = new Observability();
  const complete = async (
    request: Parameters<NonNullable<LLMProvider['complete']>>[0]
  ): Promise<LLMCompletionResponse> => {
    const scope = observability.getActiveContext();
    if (scope?.organizationId === undefined || scope.executionId === undefined)
      throw new Error('LLM usage requires execution scope');
    const reservation: UsageReservation = {
      id: randomUUID(),
      organizationId: scope.organizationId,
      executionId: scope.executionId,
      provider: provider.name,
      requestedModel: request.config?.model ?? 'provider-default',
      ...(request.versions !== undefined ? { versions: request.versions } : {}),
    };
    if (quota !== undefined) {
      const outputLimit = z
        .number()
        .int()
        .min(1)
        .max(1000)
        .parse(request.config?.maxTokens ?? 1000);
      const reservationTokens =
        Buffer.byteLength(request.prompt + (request.systemPrompt ?? ''), 'utf8') +
        8192 +
        outputLimit;
      await quota.reserve(
        reservation.organizationId,
        'tokens:' + reservation.id,
        'tokens',
        reservationTokens
      );
    }
    await ledger.reserve(reservation);
    const { result } = await observability.withExecutionSpan('llm.call', {}, async (span) => {
      const response = await (provider.complete !== undefined
        ? provider.complete(request)
        : completeWithTokenTracking(provider, request));
      const { inputTokens, outputTokens, totalTokens } = response.usage;
      if (
        ![inputTokens, outputTokens, totalTokens].every(
          (value) => Number.isSafeInteger(value) && value >= 0
        ) ||
        totalTokens !== inputTokens + outputTokens
      )
        throw new Error('Invalid provider usage');
      const price =
        prices.find(
          (entry) => entry.provider === response.provider && entry.model === response.model
        ) ?? null;
      const costUsd =
        price === null
          ? null
          : Math.round(
              (inputTokens * price.inputUsdPerMillion + outputTokens * price.outputUsdPerMillion) *
                100
            ) / 100000000;
      const record: UsageRecord = {
        ...reservation,
        provider: response.provider,
        model: response.model,
        usage: response.usage,
        usageSource: response.usageSource ?? 'unknown',
        price,
        costUsd,
      };
      await ledger.complete(record);
      if (quota !== undefined && record.usageSource === 'provider')
        await quota.settle(record.organizationId, 'tokens:' + record.id, totalTokens);
      span.setAttributes({
        ...(request.versions !== undefined
          ? {
              'llm.prompt.version': request.versions.promptVersion,
              'llm.context.version': request.versions.contextVersion,
              'llm.configuration.version': request.versions.configurationVersion,
              'llm.catalog.version': request.versions.catalogVersion,
            }
          : {}),
        'llm.provider': response.provider,
        'llm.model': response.model,
        'tokens.input': inputTokens,
        'tokens.output': outputTokens,
        'llm.usage.source': record.usageSource,
        'llm.price.known': price !== null,
        ...(costUsd !== null ? { 'llm.cost.usd': costUsd } : {}),
      });
      return response;
    });
    return result;
  };
  return {
    name: provider.name,
    complete,
    generate: async (prompt, config) => (await complete({ prompt, config })).content,
  };
}
