/**
 * @nexus/agent-runtime - Restricted Execution Agent (Phase 27)
 *
 * - Executes ONLY approved RemediationPlans (or auto-approved low-risk plans)
 * - Enforces execution agent identity: agent-executor-{orgId}-{agentId}
 * - Checks toolPermissions via PolicyEngine before every step
 * - Sandboxes execution: per-step timeout, output byte budget, and approved-domain network gate
 * - Validates tool outputs against tool JSON Schema & Zod before returning
 * - Records every step in execution_steps (input, output, status, durationMs, tokens)
 * - Halts immediately on step failure and enters compensation phase (no blind retry)
 */

import { z } from 'zod';

import { estimateTokenCount, sanitizeUntrustedToolOutput } from '@nexus/ai-core';
import { Observability } from '@nexus/observability';
import { PolicyEngine } from '@nexus/policy-engine';
import { asAgentId, asExecutionId, asOrganizationId } from '@nexus/shared';
import {
  type RegisteredTool,
  type ToolRegistry,
  createDefaultToolRegistry,
  validateAgainstJsonSchema,
  validateToolEndpointUrl,
} from '@nexus/tool-registry';

import type { RemediationPlan, RemediationStep } from './remediation-planner';
import {
  type ExecutionStepRecorder,
  InMemoryExecutionStepRecorder,
  createStepRecordId,
} from './utils';

export const DEFAULT_SANDBOX_TIMEOUT_MS = 10_000;
export const DEFAULT_SANDBOX_MAX_OUTPUT_BYTES = 65_536;
export const DEFAULT_APPROVED_TOOL_DOMAINS = ['hooks.nexus.internal', 'localhost'] as const;

export function formatExecutionAgentIdentity(organizationId: string, agentId: string): string {
  return `agent-executor-${organizationId}-${agentId}`;
}

const ExecutionToolOutputEnvelopeSchema = z.record(z.unknown());

export interface ExecutionSandboxPolicy {
  readonly timeoutMs?: number | undefined;
  readonly maxOutputBytes?: number | undefined;
  readonly allowedDomains?: readonly string[] | undefined;
}

export interface ExecutedRemediationStepRecord {
  readonly stepId: string;
  readonly order: number;
  readonly toolName: string;
  readonly input: unknown;
  readonly output: unknown;
  readonly status: 'completed' | 'failed' | 'blocked';
  readonly durationMs: number;
  readonly tokens: number;
  readonly error?: string | undefined;
  readonly compensationAction: RemediationStep['rollbackAction'];
}

export interface ExecutionAgentInput {
  readonly executionId: string;
  readonly organizationId: string;
  readonly agentId: string;
  readonly toolPermissions: readonly string[];
  readonly plan: RemediationPlan;
  readonly approvalStatus?: 'approved' | 'rejected' | 'pending' | 'expired' | 'revoked' | undefined;
  readonly sandbox?: ExecutionSandboxPolicy | undefined;
}

export interface ExecutionAgentResult {
  readonly executionId: string;
  readonly organizationId: string;
  readonly agentIdentity: string;
  readonly status: 'completed' | 'compensation_required' | 'blocked';
  readonly requiresCompensation: boolean;
  readonly failedStepId?: string | undefined;
  readonly failureReason?: string | undefined;
  readonly stepRecords: readonly ExecutedRemediationStepRecord[];
  readonly compensationCandidates: readonly ExecutedRemediationStepRecord[];
  readonly totalTokens: number;
  readonly traceSpanId: string;
  readonly completedAt: string;
}

export interface ExecutionAgentDependencies {
  readonly toolRegistry?: ToolRegistry | undefined;
  readonly policyEngine?: PolicyEngine | undefined;
  readonly observability?: Observability | undefined;
  readonly stepRecorder?: ExecutionStepRecorder | undefined;
}

function validateNetworkSandbox(
  tool: RegisteredTool,
  allowedDomains: readonly string[]
): { readonly valid: boolean; readonly reason?: string | undefined } {
  if (tool.definition.provider === 'internal') {
    return { valid: true };
  }

  const endpoint = tool.definition.endpoint;
  if (endpoint === undefined || endpoint.trim().length === 0) {
    return { valid: false, reason: `External tool "${tool.definition.name}" missing endpoint URL` };
  }

  const ssrfCheck = validateToolEndpointUrl(endpoint);
  if (!ssrfCheck.valid) {
    return ssrfCheck;
  }

  const hostname = new URL(endpoint).hostname.toLowerCase();
  const normalizedAllowed = allowedDomains.map((domain) => domain.trim().toLowerCase());
  const matches = normalizedAllowed.some(
    (allowed) => hostname === allowed || hostname.endsWith(`.${allowed}`)
  );
  if (!matches) {
    return {
      valid: false,
      reason: `Sandbox network block: domain "${hostname}" is not in approved external domain allowlist`,
    };
  }

  return { valid: true };
}

async function runWithTimeout<T>(work: Promise<T>, timeoutMs: number, stepId: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Sandbox timeout (${timeoutMs}ms) exceeded while executing "${stepId}"`));
    }, timeoutMs);
  });

  try {
    return await Promise.race([work, timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export class ExecutionAgent {
  private readonly toolRegistry: ToolRegistry;
  private readonly policyEngine: PolicyEngine;
  private readonly observability: Observability;
  private readonly stepRecorder: ExecutionStepRecorder;

  constructor(deps: ExecutionAgentDependencies = {}) {
    this.toolRegistry = deps.toolRegistry ?? createDefaultToolRegistry();
    this.policyEngine = deps.policyEngine ?? new PolicyEngine();
    this.observability = deps.observability ?? new Observability();
    this.stepRecorder = deps.stepRecorder ?? new InMemoryExecutionStepRecorder();
  }

  async executePlan(input: ExecutionAgentInput): Promise<ExecutionAgentResult> {
    const agentIdentity = formatExecutionAgentIdentity(input.organizationId, input.agentId);
    const timeoutMs = input.sandbox?.timeoutMs ?? DEFAULT_SANDBOX_TIMEOUT_MS;
    const maxOutputBytes = input.sandbox?.maxOutputBytes ?? DEFAULT_SANDBOX_MAX_OUTPUT_BYTES;
    const allowedDomains = input.sandbox?.allowedDomains ?? DEFAULT_APPROVED_TOOL_DOMAINS;

    if (input.plan.status === 'invalidated') {
      throw new Error(
        `Execution blocked: remediation plan "${input.plan.id}" was invalidated (${input.plan.invalidationReason ?? 'incident changed'})`
      );
    }

    if (input.plan.requiresHumanApproval && input.approvalStatus !== 'approved') {
      throw new Error(
        `Execution blocked: remediation plan "${input.plan.id}" requires human approval (approvalStatus="${input.approvalStatus ?? 'pending'}")`
      );
    }

    const { result, span } = await this.observability.withAgentSpan(
      'agent.execute',
      {
        agentId: asAgentId(agentIdentity),
        executionId: asExecutionId(input.executionId),
        organizationId: asOrganizationId(input.organizationId),
        actorType: 'agent',
      },
      async () => {
        const orderedSteps = [...input.plan.steps].sort((a, b) => a.order - b.order);
        const stepRecords: ExecutedRemediationStepRecord[] = [];
        const completedSteps: ExecutedRemediationStepRecord[] = [];
        let totalTokens = 0;

        for (const step of orderedSteps) {
          const stepStarted = Date.now();
          const inputTokens = estimateTokenCount(JSON.stringify(step.toolInput));

          // 1. Validate agent toolPermissions
          const permDecision = this.policyEngine.evaluateAgentToolAccess({
            agentId: input.agentId,
            organizationId: input.organizationId,
            toolName: step.toolName,
            toolPermissions: input.toolPermissions,
          });
          if (!permDecision.allowed) {
            const reason =
              permDecision.reason ?? `Tool "${step.toolName}" denied by agent toolPermissions`;
            const blockedRecord: ExecutedRemediationStepRecord = {
              stepId: step.stepId,
              order: step.order,
              toolName: step.toolName,
              input: step.toolInput,
              output: null,
              status: 'blocked',
              durationMs: 0,
              tokens: inputTokens,
              error: reason,
              compensationAction: step.rollbackAction,
            };
            stepRecords.push(blockedRecord);
            totalTokens += inputTokens;

            await this.recordStepToHistory(input, agentIdentity, blockedRecord);
            return {
              status:
                completedSteps.length > 0
                  ? ('compensation_required' as const)
                  : ('blocked' as const),
              requiresCompensation: completedSteps.length > 0,
              failedStepId: step.stepId,
              failureReason: reason,
              stepRecords,
              compensationCandidates: [...completedSteps].reverse(),
              totalTokens,
            };
          }

          const registered = this.toolRegistry.get(step.toolName);
          if (registered === undefined) {
            const reason = `Tool "${step.toolName}" is not registered in ToolRegistry`;
            const failedRecord: ExecutedRemediationStepRecord = {
              stepId: step.stepId,
              order: step.order,
              toolName: step.toolName,
              input: step.toolInput,
              output: null,
              status: 'failed',
              durationMs: 0,
              tokens: inputTokens,
              error: reason,
              compensationAction: step.rollbackAction,
            };
            stepRecords.push(failedRecord);
            totalTokens += inputTokens;
            await this.recordStepToHistory(input, agentIdentity, failedRecord);

            return {
              status: 'compensation_required' as const,
              requiresCompensation: true,
              failedStepId: step.stepId,
              failureReason: reason,
              stepRecords,
              compensationCandidates: [...completedSteps].reverse(),
              totalTokens,
            };
          }

          // 2. Network sandbox check for external/HTTP/MCP endpoints
          const netCheck = validateNetworkSandbox(registered, allowedDomains);
          if (!netCheck.valid) {
            const reason = netCheck.reason ?? 'Blocked by network sandbox';
            const blockedRecord: ExecutedRemediationStepRecord = {
              stepId: step.stepId,
              order: step.order,
              toolName: step.toolName,
              input: step.toolInput,
              output: null,
              status: 'blocked',
              durationMs: 0,
              tokens: inputTokens,
              error: reason,
              compensationAction: step.rollbackAction,
            };
            stepRecords.push(blockedRecord);
            totalTokens += inputTokens;
            await this.recordStepToHistory(input, agentIdentity, blockedRecord);

            return {
              status:
                completedSteps.length > 0
                  ? ('compensation_required' as const)
                  : ('blocked' as const),
              requiresCompensation: completedSteps.length > 0,
              failedStepId: step.stepId,
              failureReason: reason,
              stepRecords,
              compensationCandidates: [...completedSteps].reverse(),
              totalTokens,
            };
          }

          // 3. Execute tool inside timeout + payload size sandbox (no blind retry)
          try {
            const rawExec = await runWithTimeout(
              registered.execute({
                id: createStepRecordId(),
                toolId: registered.definition.id,
                agentId: asAgentId(agentIdentity),
                idempotencyKey: `${input.executionId}:${step.stepId}`,
                input: step.toolInput,
                requestedAt: new Date(),
              }),
              timeoutMs,
              step.stepId
            );

            const durationMs = Math.max(0, Date.now() - stepStarted);
            if (!rawExec.ok) {
              const failedRecord: ExecutedRemediationStepRecord = {
                stepId: step.stepId,
                order: step.order,
                toolName: step.toolName,
                input: step.toolInput,
                output: null,
                status: rawExec.code === 'AUTHORIZATION_DENIED' ? 'blocked' : 'failed',
                durationMs,
                tokens: inputTokens,
                error: rawExec.error,
                compensationAction: step.rollbackAction,
              };
              stepRecords.push(failedRecord);
              totalTokens += inputTokens;
              await this.recordStepToHistory(input, agentIdentity, failedRecord);

              return {
                status:
                  rawExec.code === 'AUTHORIZATION_DENIED' && completedSteps.length === 0
                    ? ('blocked' as const)
                    : ('compensation_required' as const),
                requiresCompensation:
                  rawExec.code !== 'AUTHORIZATION_DENIED' || completedSteps.length > 0,
                failedStepId: step.stepId,
                failureReason: rawExec.error,
                stepRecords,
                compensationCandidates: [...completedSteps].reverse(),
                totalTokens,
              };
            }

            const serializedOutput = JSON.stringify(rawExec.output);
            if (Buffer.byteLength(serializedOutput, 'utf8') > maxOutputBytes) {
              const err = `Sandbox output limit exceeded (${Buffer.byteLength(serializedOutput, 'utf8')} > ${maxOutputBytes} bytes)`;
              const failedRecord: ExecutedRemediationStepRecord = {
                stepId: step.stepId,
                order: step.order,
                toolName: step.toolName,
                input: step.toolInput,
                output: null,
                status: 'failed',
                durationMs,
                tokens: inputTokens,
                error: err,
                compensationAction: step.rollbackAction,
              };
              stepRecords.push(failedRecord);
              totalTokens += inputTokens;
              await this.recordStepToHistory(input, agentIdentity, failedRecord);

              return {
                status: 'compensation_required' as const,
                requiresCompensation: true,
                failedStepId: step.stepId,
                failureReason: err,
                stepRecords,
                compensationCandidates: [...completedSteps].reverse(),
                totalTokens,
              };
            }

            // 4. Validate tool output against JSON Schema + Zod before returning to agent
            const schemaCheck = validateAgainstJsonSchema(
              registered.definition.outputSchema,
              rawExec.output,
              '$.output'
            );
            const zodCheck = ExecutionToolOutputEnvelopeSchema.safeParse(rawExec.output);
            if (!schemaCheck.valid || !zodCheck.success) {
              const err = `Tool "${step.toolName}" returned invalid output: ${schemaCheck.errors.join('; ') || 'Invalid object shape'}`;
              const failedRecord: ExecutedRemediationStepRecord = {
                stepId: step.stepId,
                order: step.order,
                toolName: step.toolName,
                input: step.toolInput,
                output: rawExec.output,
                status: 'failed',
                durationMs,
                tokens: inputTokens,
                error: err,
                compensationAction: step.rollbackAction,
              };
              stepRecords.push(failedRecord);
              totalTokens += inputTokens;
              await this.recordStepToHistory(input, agentIdentity, failedRecord);

              return {
                status: 'compensation_required' as const,
                requiresCompensation: true,
                failedStepId: step.stepId,
                failureReason: err,
                stepRecords,
                compensationCandidates: [...completedSteps].reverse(),
                totalTokens,
              };
            }

            const sanitized = sanitizeUntrustedToolOutput(serializedOutput, step.toolName);
            const stepTokens = inputTokens + estimateTokenCount(sanitized.sanitizedText);
            const completedRecord: ExecutedRemediationStepRecord = {
              stepId: step.stepId,
              order: step.order,
              toolName: step.toolName,
              input: step.toolInput,
              output: zodCheck.data,
              status: 'completed',
              durationMs,
              tokens: stepTokens,
              compensationAction: step.rollbackAction,
            };
            stepRecords.push(completedRecord);
            completedSteps.push(completedRecord);
            totalTokens += stepTokens;

            await this.recordStepToHistory(input, agentIdentity, completedRecord);
          } catch (error: unknown) {
            const durationMs = Math.max(0, Date.now() - stepStarted);
            const message = error instanceof Error ? error.message : String(error);
            const failedRecord: ExecutedRemediationStepRecord = {
              stepId: step.stepId,
              order: step.order,
              toolName: step.toolName,
              input: step.toolInput,
              output: null,
              status: 'failed',
              durationMs,
              tokens: inputTokens,
              error: message,
              compensationAction: step.rollbackAction,
            };
            stepRecords.push(failedRecord);
            totalTokens += inputTokens;
            await this.recordStepToHistory(input, agentIdentity, failedRecord);

            return {
              status: 'compensation_required' as const,
              requiresCompensation: true,
              failedStepId: step.stepId,
              failureReason: message,
              stepRecords,
              compensationCandidates: [...completedSteps].reverse(),
              totalTokens,
            };
          }
        }

        return {
          status: 'completed' as const,
          requiresCompensation: false,
          stepRecords,
          compensationCandidates: [],
          totalTokens,
        };
      }
    );

    return {
      executionId: input.executionId,
      organizationId: input.organizationId,
      agentIdentity,
      status: result.status,
      requiresCompensation: result.requiresCompensation,
      ...(result.failedStepId !== undefined ? { failedStepId: result.failedStepId } : {}),
      ...(result.failureReason !== undefined ? { failureReason: result.failureReason } : {}),
      stepRecords: result.stepRecords,
      compensationCandidates: result.compensationCandidates,
      totalTokens: result.totalTokens,
      traceSpanId: span.id,
      completedAt: new Date().toISOString(),
    };
  }

  private async recordStepToHistory(
    input: ExecutionAgentInput,
    agentIdentity: string,
    record: ExecutedRemediationStepRecord
  ): Promise<void> {
    await this.stepRecorder.saveStep({
      id: createStepRecordId(),
      executionId: input.executionId,
      organizationId: input.organizationId,
      agentId: agentIdentity,
      stepName: `execute:${record.stepId}`,
      status: record.status === 'completed' ? 'completed' : 'failed',
      input: record.input,
      output: record.output,
      durationMs: record.durationMs,
      tokenUsage: {
        inputTokens: record.tokens,
        outputTokens: 0,
        totalTokens: record.tokens,
      },
      recordedAt: new Date().toISOString(),
    });
  }
}
