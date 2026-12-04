/**
 * @nexus/agent-runtime - Compensation & Rollback Engine (Saga Pattern, Phase 31)
 *
 * - Maintains a LIFO stack of completed operations, each with an explicit compensate() handler
 * - Supports built-in Saga semantics:
 *     create-draft-ticket -> delete-draft
 *     reserve-resource -> release-reservation
 *     update-record -> restore-previous-value
 *     send-email -> irreversible (explicit warning; stronger dual approval required)
 * - Executes compensations strictly in reverse LIFO order on failure
 * - Routes failed compensations to Dead Letter Queue + triggers human alert
 * - Records immutable CompensationAuditEntry records & persists compensation steps
 */

import { Observability } from '@nexus/observability';
import { PolicyEngine } from '@nexus/policy-engine';
import { asAgentId, asOrganizationId } from '@nexus/shared';

import type { ExecutedRemediationStepRecord } from './execution-agent';
import {
  type ExecutionStepRecorder,
  InMemoryExecutionStepRecorder,
  createStepRecordId,
} from './utils';

export type BuiltinCompensatableOperationType =
  'create-draft-ticket' | 'reserve-resource' | 'update-record' | 'send-email';

export interface ReversibilityClassification {
  readonly irreversible: boolean;
  readonly defaultCompensationAction: string;
  readonly requiresElevatedApprovals: number;
  readonly warning?: string | undefined;
}

const DEFAULT_COMPENSATION_MAP: Readonly<Record<string, ReversibilityClassification>> = {
  'create-draft-ticket': {
    irreversible: false,
    defaultCompensationAction: 'delete-draft',
    requiresElevatedApprovals: 1,
  },
  'reserve-resource': {
    irreversible: false,
    defaultCompensationAction: 'release-reservation',
    requiresElevatedApprovals: 1,
  },
  'update-record': {
    irreversible: false,
    defaultCompensationAction: 'restore-previous-value',
    requiresElevatedApprovals: 1,
  },
  'send-email': {
    irreversible: true,
    defaultCompensationAction: 'irreversible-warning',
    requiresElevatedApprovals: 2,
    warning:
      'Operation "send-email" cannot be rolled back once sent; manual recipient follow-up may be required.',
  },
  'send-notification-email': {
    irreversible: true,
    defaultCompensationAction: 'irreversible-warning',
    requiresElevatedApprovals: 2,
    warning:
      'Operation "send-notification-email" is irreversible after delivery; manual follow-up may be required.',
  },
};

export function classifyOperationReversibility(
  operationType: string,
  explicitIrreversible?: boolean
): ReversibilityClassification {
  const normalized = operationType.trim().toLowerCase();
  const matched = DEFAULT_COMPENSATION_MAP[normalized];
  if (matched !== undefined) {
    if (explicitIrreversible === true && !matched.irreversible) {
      return {
        ...matched,
        irreversible: true,
        requiresElevatedApprovals: 2,
        warning: `Operation "${operationType}" is marked irreversible and requires dual human approval.`,
      };
    }
    return matched;
  }

  if (explicitIrreversible === true) {
    return {
      irreversible: true,
      defaultCompensationAction: 'irreversible-warning',
      requiresElevatedApprovals: 2,
      warning: `Operation "${operationType}" is irreversible; automatic rollback is not possible.`,
    };
  }

  return {
    irreversible: false,
    defaultCompensationAction: `compensate:${normalized}`,
    requiresElevatedApprovals: 1,
  };
}

export interface IrreversibleApprovalCheckInput {
  readonly organizationId: string;
  readonly actorId: string;
  readonly operationType: string;
  readonly resource: string;
  readonly riskLevel: 'low' | 'medium' | 'high' | 'critical';
  readonly approvalsGranted: number;
  readonly explicitIrreversible?: boolean | undefined;
  readonly environment?: 'staging' | 'production' | undefined;
  readonly policyEngine?: PolicyEngine | undefined;
}

export interface IrreversibleApprovalCheckResult {
  readonly allowed: boolean;
  readonly irreversible: boolean;
  readonly requiredApprovals: number;
  readonly approvalsGranted: number;
  readonly reason: string;
  readonly warning?: string | undefined;
}

export function validateIrreversibleOperationApproval(
  input: IrreversibleApprovalCheckInput
): IrreversibleApprovalCheckResult {
  const classification = classifyOperationReversibility(
    input.operationType,
    input.explicitIrreversible
  );

  const policyEngine = input.policyEngine ?? new PolicyEngine();
  const mappedRiskLevel: 'low' | 'medium' | 'high' =
    input.riskLevel === 'critical' ? 'high' : input.riskLevel;
  const scopedOrgId = asOrganizationId(input.organizationId);
  const policyOutcome = policyEngine.evaluatePolicyAsCode({
    request: {
      agentId: asAgentId(input.actorId),
      organizationId: scopedOrgId,
      action: input.operationType,
      resource: input.resource,
      riskLevel: mappedRiskLevel,
      environment: input.environment,
      isIrreversible: classification.irreversible,
    },
    context: {
      actorOrganizationId: scopedOrgId,
      targetOrganizationId: scopedOrgId,
    },
  });

  const isHardDeny =
    !policyOutcome.allowed &&
    !policyOutcome.requiresApproval &&
    policyOutcome.matchedPolicyId !== 'builtin-default-deny';

  if (isHardDeny) {
    return {
      allowed: false,
      irreversible: classification.irreversible,
      requiredApprovals: classification.requiresElevatedApprovals,
      approvalsGranted: input.approvalsGranted,
      reason: policyOutcome.reason,
      ...(classification.warning !== undefined ? { warning: classification.warning } : {}),
    };
  }

  if (input.approvalsGranted < classification.requiresElevatedApprovals) {
    const reqApprovals = classification.requiresElevatedApprovals;
    return {
      allowed: false,
      irreversible: classification.irreversible,
      requiredApprovals: reqApprovals,
      approvalsGranted: input.approvalsGranted,
      reason: classification.irreversible
        ? `Irreversible operation "${input.operationType}" requires elevated dual approval (${reqApprovals} approvals required, ${input.approvalsGranted} granted).`
        : `Operation "${input.operationType}" requires at least ${reqApprovals} approval (${input.approvalsGranted} granted).`,
      ...(classification.warning !== undefined ? { warning: classification.warning } : {}),
    };
  }

  return {
    allowed: true,
    irreversible: classification.irreversible,
    requiredApprovals: classification.requiresElevatedApprovals,
    approvalsGranted: input.approvalsGranted,
    reason: classification.irreversible
      ? `Approved under elevated dual-control (${input.approvalsGranted}/${classification.requiresElevatedApprovals}) with irreversible warning.`
      : 'Approved for execution.',
    ...(classification.warning !== undefined ? { warning: classification.warning } : {}),
  };
}

export interface CompensationContext {
  readonly operationId: string;
  readonly executionId: string;
  readonly organizationId: string;
  readonly stepId: string;
  readonly triggeredBy: string;
  readonly input: unknown;
  readonly output: unknown;
  readonly previousState?: unknown;
}

export type CompensateHandler = (context: CompensationContext) => Promise<unknown>;

export interface CompensatableOperationInput {
  readonly operationId?: string | undefined;
  readonly executionId: string;
  readonly organizationId: string;
  readonly stepId: string;
  readonly operationType: BuiltinCompensatableOperationType | string;
  readonly compensationAction?: string | undefined;
  readonly irreversible?: boolean | undefined;
  readonly input: unknown;
  readonly output: unknown;
  readonly previousState?: unknown;
  readonly compensate?: CompensateHandler | undefined;
}

export interface CompensationStackEntry {
  readonly operationId: string;
  readonly executionId: string;
  readonly organizationId: string;
  readonly stepId: string;
  readonly operationType: string;
  readonly compensationAction: string;
  readonly irreversible: boolean;
  readonly warning?: string | undefined;
  readonly input: unknown;
  readonly output: unknown;
  readonly previousState?: unknown;
  readonly completedAt: string;
  readonly compensate: CompensateHandler;
}

export interface IrreversibleOperationWarning {
  readonly operationId: string;
  readonly stepId: string;
  readonly operationType: string;
  readonly warning: string;
  readonly flaggedAt: string;
}

export interface CompensationAuditEntry {
  readonly compensationId: string;
  readonly executionId: string;
  readonly organizationId: string;
  readonly operationId: string;
  readonly stepId: string;
  readonly operationType: string;
  readonly compensationAction: string;
  readonly status: 'compensated' | 'irreversible_skipped' | 'failed';
  readonly triggeredBy: string;
  readonly compensatedAt: string;
  readonly durationMs: number;
  readonly output?: unknown;
  readonly error?: string | undefined;
  readonly warning?: string | undefined;
}

export interface CompensationDeadLetterItem {
  readonly dlqEntryId: string;
  readonly executionId: string;
  readonly organizationId: string;
  readonly operationId: string;
  readonly stepId: string;
  readonly operationType: string;
  readonly compensationAction: string;
  readonly failureReason: string;
  readonly failedAt: string;
  readonly triggeredBy: string;
}

export interface CompensationDeadLetterSink {
  enqueue(item: CompensationDeadLetterItem): Promise<void>;
}

export interface CompensationAlertEvent {
  readonly executionId: string;
  readonly organizationId: string;
  readonly operationId: string;
  readonly stepId: string;
  readonly severity: 'high' | 'critical';
  readonly message: string;
  readonly triggeredBy: string;
  readonly timestamp: string;
}

export interface CompensationAlertNotifier {
  notifyCompensationFailure(alert: CompensationAlertEvent): Promise<void>;
}

export class InMemoryCompensationDeadLetterSink implements CompensationDeadLetterSink {
  private readonly items: CompensationDeadLetterItem[] = [];

  async enqueue(item: CompensationDeadLetterItem): Promise<void> {
    this.items.push(item);
  }

  getItems(): readonly CompensationDeadLetterItem[] {
    return [...this.items];
  }
}

export interface CompensationRollbackInput {
  readonly executionId: string;
  readonly organizationId: string;
  readonly triggeredBy: string;
  readonly failureReason: string;
  readonly stepRecorder?: ExecutionStepRecorder | undefined;
  readonly deadLetterSink?: CompensationDeadLetterSink | undefined;
  readonly alertNotifier?: CompensationAlertNotifier | undefined;
}

export interface CompensationExecutionReport {
  readonly executionId: string;
  readonly organizationId: string;
  readonly triggeredBy: string;
  readonly failureReason: string;
  readonly status:
    'compensated' | 'compensated_with_warnings' | 'partial_failure_dlq' | 'nothing_to_compensate';
  readonly compensatedStepIds: readonly string[];
  readonly skippedIrreversibleStepIds: readonly string[];
  readonly failedStepIds: readonly string[];
  readonly warnings: readonly IrreversibleOperationWarning[];
  readonly auditTrail: readonly CompensationAuditEntry[];
  readonly dlqEntries: readonly CompensationDeadLetterItem[];
  readonly startedAt: string;
  readonly completedAt: string;
}

function defaultBuiltinCompensate(
  operationType: string,
  compensationAction: string
): CompensateHandler {
  return async (ctx: CompensationContext): Promise<unknown> => ({
    action: compensationAction,
    operationType,
    stepId: ctx.stepId,
    restoredPreviousState: ctx.previousState ?? null,
    revertedOutput: ctx.output ?? null,
    compensatedBy: ctx.triggeredBy,
    compensatedAt: new Date().toISOString(),
  });
}

export class CompensationEngine {
  private readonly stack: CompensationStackEntry[] = [];
  private readonly auditHistory: CompensationAuditEntry[] = [];
  private readonly observability: Observability;
  private readonly defaultStepRecorder: ExecutionStepRecorder;

  constructor(
    options: {
      readonly observability?: Observability | undefined;
      readonly stepRecorder?: ExecutionStepRecorder | undefined;
    } = {}
  ) {
    this.observability = options.observability ?? new Observability();
    this.defaultStepRecorder = options.stepRecorder ?? new InMemoryExecutionStepRecorder();
  }

  push(input: CompensatableOperationInput): CompensationStackEntry {
    const classification = classifyOperationReversibility(input.operationType, input.irreversible);
    const operationId = input.operationId ?? createStepRecordId();
    const trimmedAction = input.compensationAction?.trim() ?? '';
    const compensationAction =
      trimmedAction.length > 0 ? trimmedAction : classification.defaultCompensationAction;

    const entry: CompensationStackEntry = {
      operationId,
      executionId: input.executionId,
      organizationId: input.organizationId,
      stepId: input.stepId,
      operationType: input.operationType,
      compensationAction,
      irreversible: classification.irreversible,
      ...(classification.warning !== undefined ? { warning: classification.warning } : {}),
      input: input.input,
      output: input.output,
      ...(input.previousState !== undefined ? { previousState: input.previousState } : {}),
      completedAt: new Date().toISOString(),
      compensate:
        input.compensate ?? defaultBuiltinCompensate(input.operationType, compensationAction),
    };

    this.stack.push(entry);
    return entry;
  }

  pushExecutedStep(params: {
    readonly executionId: string;
    readonly organizationId: string;
    readonly step: ExecutedRemediationStepRecord;
    readonly irreversible?: boolean | undefined;
    readonly previousState?: unknown;
    readonly compensate?: CompensateHandler | undefined;
  }): CompensationStackEntry {
    return this.push({
      executionId: params.executionId,
      organizationId: params.organizationId,
      stepId: params.step.stepId,
      operationType: params.step.toolName,
      compensationAction: params.step.compensationAction.toolName,
      irreversible: params.irreversible,
      input: params.step.input,
      output: params.step.output,
      previousState: params.previousState ?? params.step.compensationAction.toolInput,
      compensate: params.compensate,
    });
  }

  getStack(): readonly CompensationStackEntry[] {
    return [...this.stack];
  }

  getAuditHistory(): readonly CompensationAuditEntry[] {
    return [...this.auditHistory];
  }

  listIrreversibleWarnings(): readonly IrreversibleOperationWarning[] {
    return this.stack
      .filter((entry) => entry.irreversible)
      .map((entry) => ({
        operationId: entry.operationId,
        stepId: entry.stepId,
        operationType: entry.operationType,
        warning:
          entry.warning ??
          `Operation "${entry.operationType}" cannot be automatically rolled back.`,
        flaggedAt: entry.completedAt,
      }));
  }

  async rollback(input: CompensationRollbackInput): Promise<CompensationExecutionReport> {
    const startedAt = new Date().toISOString();
    const stepRecorder = input.stepRecorder ?? this.defaultStepRecorder;

    if (this.stack.length === 0) {
      return {
        executionId: input.executionId,
        organizationId: input.organizationId,
        triggeredBy: input.triggeredBy,
        failureReason: input.failureReason,
        status: 'nothing_to_compensate',
        compensatedStepIds: [],
        skippedIrreversibleStepIds: [],
        failedStepIds: [],
        warnings: [],
        auditTrail: [],
        dlqEntries: [],
        startedAt,
        completedAt: new Date().toISOString(),
      };
    }

    const compensatedStepIds: string[] = [];
    const skippedIrreversibleStepIds: string[] = [];
    const failedStepIds: string[] = [];
    const warnings: IrreversibleOperationWarning[] = [];
    const auditTrail: CompensationAuditEntry[] = [];
    const dlqEntries: CompensationDeadLetterItem[] = [];

    await this.observability.withAgentSpan(
      'compensation.rollback',
      {
        executionId: input.executionId,
        organizationId: input.organizationId,
        agentId: input.triggeredBy,
        actorType: 'agent',
      },
      async (spanContext): Promise<void> => {
        // Strictly pop in reverse LIFO order
        while (this.stack.length > 0) {
          const entry = this.stack.pop();
          if (entry === undefined) {
            break;
          }

          const stepStartedMs = Date.now();

          if (entry.irreversible) {
            const warningMessage =
              entry.warning ??
              `Operation "${entry.operationType}" is irreversible and cannot be compensated.`;
            const nowIso = new Date().toISOString();

            const warnObj: IrreversibleOperationWarning = {
              operationId: entry.operationId,
              stepId: entry.stepId,
              operationType: entry.operationType,
              warning: warningMessage,
              flaggedAt: nowIso,
            };
            warnings.push(warnObj);
            skippedIrreversibleStepIds.push(entry.stepId);

            const auditEntry: CompensationAuditEntry = {
              compensationId: createStepRecordId(),
              executionId: input.executionId,
              organizationId: input.organizationId,
              operationId: entry.operationId,
              stepId: entry.stepId,
              operationType: entry.operationType,
              compensationAction: 'irreversible-warning',
              status: 'irreversible_skipped',
              triggeredBy: input.triggeredBy,
              compensatedAt: nowIso,
              durationMs: 0,
              warning: warningMessage,
            };
            auditTrail.push(auditEntry);
            this.auditHistory.push(auditEntry);

            await stepRecorder.saveStep({
              id: auditEntry.compensationId,
              executionId: input.executionId,
              organizationId: input.organizationId,
              agentId: input.triggeredBy,
              stepName: `compensate:${entry.stepId}:${entry.operationType}`,
              status: 'completed',
              input: {
                operationId: entry.operationId,
                irreversible: true,
                triggeredBy: input.triggeredBy,
              },
              output: { warning: warningMessage },
              durationMs: 0,
              traceSpanId: spanContext.executionId,
              recordedAt: nowIso,
            });
            continue;
          }

          try {
            const compOutput = await entry.compensate({
              operationId: entry.operationId,
              executionId: entry.executionId,
              organizationId: entry.organizationId,
              stepId: entry.stepId,
              triggeredBy: input.triggeredBy,
              input: entry.input,
              output: entry.output,
              previousState: entry.previousState,
            });
            const durationMs = Math.max(0, Date.now() - stepStartedMs);
            const nowIso = new Date().toISOString();
            compensatedStepIds.push(entry.stepId);

            const auditEntry: CompensationAuditEntry = {
              compensationId: createStepRecordId(),
              executionId: input.executionId,
              organizationId: input.organizationId,
              operationId: entry.operationId,
              stepId: entry.stepId,
              operationType: entry.operationType,
              compensationAction: entry.compensationAction,
              status: 'compensated',
              triggeredBy: input.triggeredBy,
              compensatedAt: nowIso,
              durationMs,
              output: compOutput,
            };
            auditTrail.push(auditEntry);
            this.auditHistory.push(auditEntry);

            await stepRecorder.saveStep({
              id: auditEntry.compensationId,
              executionId: input.executionId,
              organizationId: input.organizationId,
              agentId: input.triggeredBy,
              stepName: `compensate:${entry.stepId}:${entry.compensationAction}`,
              status: 'completed',
              input: {
                operationId: entry.operationId,
                previousState: entry.previousState ?? null,
                triggeredBy: input.triggeredBy,
              },
              output: compOutput,
              durationMs,
              traceSpanId: spanContext.executionId,
              recordedAt: nowIso,
            });
          } catch (error: unknown) {
            const durationMs = Math.max(0, Date.now() - stepStartedMs);
            const nowIso = new Date().toISOString();
            const failureReason = error instanceof Error ? error.message : String(error);
            failedStepIds.push(entry.stepId);

            const dlqItem: CompensationDeadLetterItem = {
              dlqEntryId: createStepRecordId(),
              executionId: input.executionId,
              organizationId: input.organizationId,
              operationId: entry.operationId,
              stepId: entry.stepId,
              operationType: entry.operationType,
              compensationAction: entry.compensationAction,
              failureReason,
              failedAt: nowIso,
              triggeredBy: input.triggeredBy,
            };
            dlqEntries.push(dlqItem);

            if (input.deadLetterSink !== undefined) {
              await input.deadLetterSink.enqueue(dlqItem);
            }
            if (input.alertNotifier !== undefined) {
              await input.alertNotifier.notifyCompensationFailure({
                executionId: input.executionId,
                organizationId: input.organizationId,
                operationId: entry.operationId,
                stepId: entry.stepId,
                severity: 'critical',
                message: `Compensation failed for step "${entry.stepId}" (${entry.compensationAction}): ${failureReason}`,
                triggeredBy: input.triggeredBy,
                timestamp: nowIso,
              });
            }

            const auditEntry: CompensationAuditEntry = {
              compensationId: createStepRecordId(),
              executionId: input.executionId,
              organizationId: input.organizationId,
              operationId: entry.operationId,
              stepId: entry.stepId,
              operationType: entry.operationType,
              compensationAction: entry.compensationAction,
              status: 'failed',
              triggeredBy: input.triggeredBy,
              compensatedAt: nowIso,
              durationMs,
              error: failureReason,
            };
            auditTrail.push(auditEntry);
            this.auditHistory.push(auditEntry);

            await stepRecorder.saveStep({
              id: auditEntry.compensationId,
              executionId: input.executionId,
              organizationId: input.organizationId,
              agentId: input.triggeredBy,
              stepName: `compensate:${entry.stepId}:${entry.compensationAction}`,
              status: 'failed',
              input: {
                operationId: entry.operationId,
                triggeredBy: input.triggeredBy,
              },
              output: { dlqEntryId: dlqItem.dlqEntryId, error: failureReason },
              durationMs,
              traceSpanId: spanContext.executionId,
              recordedAt: nowIso,
            });
          }
        }
      }
    );

    let status: CompensationExecutionReport['status'] = 'compensated';
    if (failedStepIds.length > 0) {
      status = 'partial_failure_dlq';
    } else if (warnings.length > 0) {
      status = 'compensated_with_warnings';
    }

    return {
      executionId: input.executionId,
      organizationId: input.organizationId,
      triggeredBy: input.triggeredBy,
      failureReason: input.failureReason,
      status,
      compensatedStepIds,
      skippedIrreversibleStepIds,
      failedStepIds,
      warnings,
      auditTrail,
      dlqEntries,
      startedAt,
      completedAt: new Date().toISOString(),
    };
  }
}
