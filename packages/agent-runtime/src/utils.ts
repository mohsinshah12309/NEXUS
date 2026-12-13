/**
 * @nexus/agent-runtime - Shared JSON Parsing & Execution Step Persistence Helpers
 * Phases 21-23: Triage, Investigation & Root Cause Analysis
 */

import crypto from 'node:crypto';

import type { z } from 'zod';

import type { TokenUsage } from '@nexus/ai-core';
import { Observability } from '@nexus/observability';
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
export async function parseStructuredJson<TSchema extends z.ZodTypeAny>(
  rawContent: string,
  schema: TSchema,
  contextLabel: string
): Promise<z.infer<TSchema>> {
  const { result } = await new Observability().withExecutionSpan(
    'llm.structured.validate',
    {},
    (span) => {
      if (Buffer.byteLength(rawContent, 'utf8') > 65536)
        throw new Error(`${contextLabel} output exceeds structured size limit`);
      const trimmed = rawContent.trim();
      const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
      const candidate = fenced?.[1]?.trim() ?? trimmed;
      if (fenced !== null)
        span.addEvent('structured_output.repair', {
          'repair.kind': 'single_markdown_fence',
          'repair.attempts': 1,
        });
      let parsedRaw: unknown;
      try {
        parsedRaw = JSON.parse(candidate) as unknown;
      } catch {
        throw new Error(`${contextLabel} returned non-JSON output`);
      }
      const pending: { value: unknown; depth: number }[] = [{ value: parsedRaw, depth: 0 }];
      while (pending.length > 0) {
        const item = pending.pop();
        if (item === undefined) break;
        if (item.depth > 32) throw new Error(`${contextLabel} output exceeds nesting limit`);
        if (item.value !== null && typeof item.value === 'object') {
          for (const [key, value] of Object.entries(item.value)) {
            if (['__proto__', 'prototype', 'constructor'].includes(key))
              throw new Error(`${contextLabel} output contains forbidden object key`);
            pending.push({ value, depth: item.depth + 1 });
          }
        }
      }
      const checked = schema.safeParse(parsedRaw);
      if (!checked.success) {
        span.addEvent('structured_output.rejected', {
          'validation.issue_count': checked.error.issues.length,
        });
        throw new Error(`${contextLabel} output failed Zod schema validation`);
      }
      span.addEvent('structured_output.validated');
      return checked.data as z.infer<TSchema>;
    }
  );
  return result;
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
