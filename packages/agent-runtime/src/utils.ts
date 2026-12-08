/**
 * @nexus/agent-runtime - Shared JSON Parsing & Execution Step Persistence Helpers
 * Phases 21-23: Triage, Investigation & Root Cause Analysis
 */

import crypto from 'node:crypto';

import type { z } from 'zod';

import type { TokenUsage } from '@nexus/ai-core';
import type { ModelProvider } from '@nexus/shared';

export interface AgentExecutionStepRecord {
  readonly id: string;
  readonly executionId: string;
  readonly organizationId: string;
  readonly agentId: string;
  readonly stepName: string;
  readonly status: 'completed' | 'failed';
  readonly input: unknown;
  readonly output: unknown;
  readonly durationMs: number;
  readonly tokenUsage?: TokenUsage | undefined;
  readonly traceSpanId?: string | undefined;
  readonly recordedAt: string;
}

export interface ExecutionStepRecorder {
  saveStep(step: AgentExecutionStepRecord): Promise<void>;
  listStepsByExecution(executionId: string): Promise<readonly AgentExecutionStepRecord[]>;
}

export class InMemoryExecutionStepRecorder implements ExecutionStepRecorder {
  private readonly steps: AgentExecutionStepRecord[] = [];

  async saveStep(step: AgentExecutionStepRecord): Promise<void> {
    this.steps.push(step);
  }

  async listStepsByExecution(executionId: string): Promise<readonly AgentExecutionStepRecord[]> {
    return this.steps.filter((step) => step.executionId === executionId);
  }

  allSteps(): readonly AgentExecutionStepRecord[] {
    return [...this.steps];
  }
}

export function createStepRecordId(): string {
  return crypto.randomUUID();
}

/**
 * Extract raw JSON text from an LLM response (stripping optional markdown fences)
 * and strictly validate against a Zod schema.
 */
export function parseStructuredJson<TSchema extends z.ZodTypeAny>(
  rawContent: string,
  schema: TSchema,
  contextLabel: string
): z.infer<TSchema> {
  const trimmed = rawContent.trim();
  const fencedMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  let candidate = fencedMatch?.[1]?.trim() ?? trimmed;

  if (!candidate.startsWith('{') && !candidate.startsWith('[')) {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      candidate = candidate.slice(firstBrace, lastBrace + 1);
    }
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(candidate) as unknown;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${contextLabel} returned non-JSON output: ${message}`);
  }

  const checked = schema.safeParse(parsedRaw);
  if (!checked.success) {
    const issues = checked.error.issues
      .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
      .join('; ');
    throw new Error(`${contextLabel} output failed Zod schema validation: ${issues}`);
  }

  return checked.data;
}

export function normalizePositiveModelConfig(override?: {
  readonly model?: string | undefined;
  readonly provider?: ModelProvider | undefined;
}): {
  readonly provider: ModelProvider;
  readonly model: string;
  readonly temperature: number;
  readonly maxTokens: number;
} {
  const provider = override?.provider ?? 'ollama';
  const rawModel = override?.model?.trim();
  const model =
    rawModel !== undefined && rawModel.length > 0
      ? rawModel
      : provider === 'groq'
        ? 'llama-3.1-8b-instant'
        : provider === 'openrouter'
          ? 'meta-llama/llama-3.3-70b-instruct:free'
          : provider === 'openai'
            ? 'gpt-4o-mini'
            : 'qwen2.5-coder:7b';
  return {
    provider,
    model,
    temperature: 0.1,
    maxTokens: 900,
  };
}
