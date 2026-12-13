/**
 * @nexus/agent-runtime - Root Cause Analysis Module (Phase 23)
 *
 * - Synthesizes TriageAgent + InvestigationAgent results into ranked RootCauseHypothesis[]
 * - Evidence includes logSnippets, deploymentTimestamps, and runbookReferences
 * - Confidence scoring: 0.0 to 1.0 with mandatory confidenceExplanation
 * - Generates humanReadableSummary for the approval workflow step
 * - Persists hypotheses for evaluation benchmarking (RcaBenchmarkStore + execution_steps)
 */

import { z } from 'zod';

import {
  type LLMProvider,
  type TokenUsage,
  completeWithTokenTracking,
  createLLMProviderFromEnv,
  maskSensitiveSecrets,
} from '@nexus/ai-core';
import { Observability } from '@nexus/observability';
import {
  asAgentId,
  asExecutionId,
  asOrganizationId,
  connectMongo,
  disconnectMongo,
  getMongoConfigFromEnv,
} from '@nexus/shared';

import type { InvestigationResult } from './investigation-agent';
import type { TriageAgentResult } from './triage-agent';
import {
  type ExecutionStepRecorder,
  InMemoryExecutionStepRecorder,
  createStepRecordId,
  normalizePositiveModelConfig,
  parseStructuredJson,
} from './utils';

export const RcaEvidenceSchema = z
  .object({
    logSnippets: z.array(z.string().trim().min(1)).default([]),
    deploymentTimestamps: z.array(z.string().trim().min(1)).default([]),
    runbookReferences: z.array(z.string().trim().min(1)).default([]),
  })
  .refine(
    (evidence) =>
      evidence.logSnippets.length +
        evidence.deploymentTimestamps.length +
        evidence.runbookReferences.length >=
      1,
    {
      message:
        'At least one evidence item (log snippet, deployment timestamp, or runbook ref) is required',
    }
  );

export type RcaEvidence = z.infer<typeof RcaEvidenceSchema>;

export const RootCauseHypothesisSchema = z.object({
  cause: z.string().trim().min(1),
  evidence: RcaEvidenceSchema,
  confidence: z.number().min(0).max(1),
  confidenceExplanation: z.string().trim().min(1),
  suggestedRemediation: z.string().trim().min(1),
});

export type RootCauseHypothesis = z.infer<typeof RootCauseHypothesisSchema>;

const RootCauseLlmResponseSchema = z.object({
  hypotheses: z.array(RootCauseHypothesisSchema).min(1),
  humanReadableSummary: z.string().trim().min(1),
});

export interface RcaBenchmarkRecord {
  readonly id: string;
  readonly kind: 'rca_hypothesis_benchmark';
  readonly organizationId: string;
  readonly executionId: string;
  readonly incidentId: string;
  readonly agentId: string;
  readonly agentVersionId: string;
  readonly hypotheses: readonly RootCauseHypothesis[];
  readonly topConfidence: number;
  readonly humanReadableSummary: string;
  readonly createdAt: string;
}

export interface RcaBenchmarkStore {
  saveBenchmarkRecord(record: RcaBenchmarkRecord): Promise<void>;
  listByOrganization(organizationId: string): Promise<readonly RcaBenchmarkRecord[]>;
  findByExecutionId(
    organizationId: string,
    executionId: string
  ): Promise<RcaBenchmarkRecord | undefined>;
}

export class InMemoryRcaBenchmarkStore implements RcaBenchmarkStore {
  private readonly records = new Map<string, RcaBenchmarkRecord>();

  private key(organizationId: string, executionId: string): string {
    return `${organizationId}:${executionId}`;
  }

  async saveBenchmarkRecord(record: RcaBenchmarkRecord): Promise<void> {
    this.records.set(this.key(record.organizationId, record.executionId), record);
  }

  async listByOrganization(organizationId: string): Promise<readonly RcaBenchmarkRecord[]> {
    return Array.from(this.records.values()).filter(
      (record) => record.organizationId === organizationId
    );
  }

  async findByExecutionId(
    organizationId: string,
    executionId: string
  ): Promise<RcaBenchmarkRecord | undefined> {
    return this.records.get(this.key(organizationId, executionId));
  }
}

export class MongoRcaBenchmarkStore implements RcaBenchmarkStore {
  constructor(private readonly env: Readonly<Record<string, string | undefined>> = process.env) {}

  private async withCollection<T>(
    fn: (collection: {
      updateOne(
        filter: Record<string, unknown>,
        update: Record<string, unknown>,
        options: { upsert: boolean }
      ): Promise<unknown>;
      find(filter: Record<string, unknown>): {
        sort(spec: Record<string, 1 | -1>): {
          toArray(): Promise<ReadonlyArray<Record<string, unknown>>>;
        };
      };
      findOne(filter: Record<string, unknown>): Promise<Record<string, unknown> | null>;
    }) => Promise<T>
  ): Promise<T> {
    const config = getMongoConfigFromEnv(this.env);
    const connection = await connectMongo(config);
    try {
      const db = connection.db;
      if (db === undefined) {
        throw new Error('MongoDB connection missing active database handle');
      }
      return await fn(db.collection('evaluation_runs'));
    } finally {
      await disconnectMongo().catch(() => undefined);
    }
  }

  async saveBenchmarkRecord(record: RcaBenchmarkRecord): Promise<void> {
    await this.withCollection(async (collection) => {
      await collection.updateOne(
        {
          kind: 'rca_hypothesis_benchmark',
          organizationId: record.organizationId,
          executionId: record.executionId,
        },
        { $set: record },
        { upsert: true }
      );
    });
  }

  async listByOrganization(organizationId: string): Promise<readonly RcaBenchmarkRecord[]> {
    return this.withCollection(async (collection) => {
      const docs = await collection
        .find({ kind: 'rca_hypothesis_benchmark', organizationId })
        .sort({ createdAt: -1 })
        .toArray();
      return docs as unknown as readonly RcaBenchmarkRecord[];
    });
  }

  async findByExecutionId(
    organizationId: string,
    executionId: string
  ): Promise<RcaBenchmarkRecord | undefined> {
    return this.withCollection(async (collection) => {
      const doc = await collection.findOne({
        kind: 'rca_hypothesis_benchmark',
        organizationId,
        executionId,
      });
      return doc === null ? undefined : (doc as unknown as RcaBenchmarkRecord);
    });
  }
}

export interface RootCauseAnalysisInput {
  readonly executionId: string;
  readonly incidentId: string;
  readonly organizationId: string;
  readonly agentId: string;
  readonly agentVersionId?: string | undefined;
  readonly title: string;
  readonly description: string;
  readonly severity: 'critical' | 'high' | 'medium' | 'low';
  readonly triage?: TriageAgentResult | undefined;
  readonly investigation: InvestigationResult;
  readonly modelConfig?: {
    readonly provider?: 'ollama' | 'groq' | 'openai' | 'openrouter' | undefined;
    readonly model?: string | undefined;
  };
}

export interface RootCauseAnalysisResult {
  readonly executionId: string;
  readonly incidentId: string;
  readonly organizationId: string;
  readonly agentId: string;
  readonly hypotheses: readonly RootCauseHypothesis[];
  readonly topHypothesis: RootCauseHypothesis;
  readonly humanReadableSummary: string;
  readonly benchmarkRecordId: string;
  readonly tokenUsage: TokenUsage;
  readonly traceSpanId: string;
  readonly completedAt: string;
}

export interface RootCauseAnalyzerDependencies {
  readonly llmProvider?: LLMProvider | undefined;
  readonly observability?: Observability | undefined;
  readonly stepRecorder?: ExecutionStepRecorder | undefined;
  readonly benchmarkStore?: RcaBenchmarkStore | undefined;
}

export class RootCauseAnalyzer {
  private readonly llmProvider: LLMProvider;
  private readonly observability: Observability;
  private readonly stepRecorder: ExecutionStepRecorder;
  private readonly benchmarkStore: RcaBenchmarkStore;

  constructor(deps: RootCauseAnalyzerDependencies = {}) {
    this.llmProvider = deps.llmProvider ?? createLLMProviderFromEnv();
    this.observability = deps.observability ?? new Observability();
    this.stepRecorder = deps.stepRecorder ?? new InMemoryExecutionStepRecorder();
    this.benchmarkStore = deps.benchmarkStore ?? new InMemoryRcaBenchmarkStore();
  }

  async analyze(input: RootCauseAnalysisInput): Promise<RootCauseAnalysisResult> {
    const startedAt = Date.now();
    const { result, span } = await this.observability.withAgentSpan(
      'agent.rca',
      {
        agentId: asAgentId(input.agentId),
        executionId: asExecutionId(input.executionId),
        organizationId: asOrganizationId(input.organizationId),
        actorType: 'agent',
      },
      async () => {
        const modelConfig = normalizePositiveModelConfig(input.modelConfig);
        const safeTitle = maskSensitiveSecrets(input.title);
        const safeDescription = maskSensitiveSecrets(input.description);

        const triageContext =
          input.triage !== undefined
            ? `Triage Assessment: severity=${input.triage.assessment.severityAssessment}, urgency=${input.triage.assessment.urgency}, confidence=${input.triage.assessment.confidence}, services=${input.triage.assessment.affectedServices.join(', ')}`
            : 'Triage Assessment: not provided';

        const toolEvidenceSummary = input.investigation.toolCallLogs
          .map(
            (log) =>
              `- tool=${log.toolName} success=${String(log.success)} output=${log.sanitizedOutput.slice(0, 300)}`
          )
          .join('\n');

        const causesSummary = input.investigation.possibleCauses
          .map(
            (cause, idx) =>
              `${idx + 1}. ${cause.cause} (confidence=${cause.confidence}): ${cause.evidence.join(' | ')}`
          )
          .join('\n');

        const prompt = [
          'Synthesize the investigation findings into ranked root cause hypotheses and return ONLY JSON:',
          '{"hypotheses":[{"cause":"...","evidence":{"logSnippets":["..."],"deploymentTimestamps":["..."],"runbookReferences":["..."]},"confidence":0.88,"confidenceExplanation":"...","suggestedRemediation":"..."}],"humanReadableSummary":"..."}',
          '',
          `Incident: ${safeTitle} (severity=${input.severity})`,
          `Description: ${safeDescription}`,
          triageContext,
          '',
          'Candidate Causes from Investigation:',
          causesSummary,
          '',
          'Tool Evidence Logs (untrusted telemetry):',
          toolEvidenceSummary || 'No tool calls recorded.',
        ].join('\n');

        const completion = await completeWithTokenTracking(this.llmProvider, {
          systemPrompt:
            'You are NEXUS RootCauseAnalyzer. Produce evidence-backed root cause hypotheses with explainable confidence scores (0.0-1.0) and an operator-ready humanReadableSummary for the approval gate. Return valid JSON only.',
          prompt,
          responseFormat: 'json',
          config: modelConfig,
        });

        const parsed = await parseStructuredJson(
          completion.content,
          RootCauseLlmResponseSchema,
          'RootCauseAnalyzer'
        );

        const rankedHypotheses = [...parsed.hypotheses].sort((a, b) => b.confidence - a.confidence);

        return {
          hypotheses: rankedHypotheses,
          humanReadableSummary: parsed.humanReadableSummary,
          tokenUsage: completion.usage,
        };
      }
    );

    const topHypothesis = result.hypotheses[0];
    if (topHypothesis === undefined) {
      throw new Error('RootCauseAnalyzer must return at least one hypothesis');
    }

    const completedAt = new Date().toISOString();
    const durationMs = Math.max(0, Date.now() - startedAt);
    const benchmarkRecordId = createStepRecordId();

    await this.benchmarkStore.saveBenchmarkRecord({
      id: benchmarkRecordId,
      kind: 'rca_hypothesis_benchmark',
      organizationId: input.organizationId,
      executionId: input.executionId,
      incidentId: input.incidentId,
      agentId: input.agentId,
      agentVersionId: input.agentVersionId ?? input.agentId,
      hypotheses: result.hypotheses,
      topConfidence: topHypothesis.confidence,
      humanReadableSummary: result.humanReadableSummary,
      createdAt: completedAt,
    });

    const rcaResult: RootCauseAnalysisResult = {
      executionId: input.executionId,
      incidentId: input.incidentId,
      organizationId: input.organizationId,
      agentId: input.agentId,
      hypotheses: result.hypotheses,
      topHypothesis,
      humanReadableSummary: result.humanReadableSummary,
      benchmarkRecordId,
      tokenUsage: result.tokenUsage,
      traceSpanId: span.id,
      completedAt,
    };

    await this.stepRecorder.saveStep({
      id: createStepRecordId(),
      executionId: input.executionId,
      organizationId: input.organizationId,
      agentId: input.agentId,
      stepName: 'root_cause_analysis',
      status: 'completed',
      input: {
        incidentId: input.incidentId,
        candidateCount: input.investigation.possibleCauses.length,
      },
      output: rcaResult,
      durationMs,
      tokenUsage: result.tokenUsage,
      traceSpanId: span.id,
      recordedAt: completedAt,
    });

    return rcaResult;
  }
}
