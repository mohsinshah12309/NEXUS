/**
 * @nexus/shared - Workflow & Versioning Domain Types
 * Phase 6: Shared TypeScript Types Package
 */

import type {
  AgentId,
  OrganizationId,
  ToolId,
  TransitionResult,
  UserId,
  WorkflowId,
  WorkflowVersionId,
} from './common';

export type WorkflowStatus = 'draft' | 'active' | 'archived';

export interface RetryPolicy {
  readonly maximumAttempts: number;
  readonly initialInterval: string;
  readonly backoffCoefficient: number;
}

export interface WorkflowStepDefinition {
  readonly stepId: string;
  readonly agentId: AgentId;
  readonly toolId?: ToolId | undefined;
  readonly inputMapping: Readonly<Record<string, string>>;
  readonly outputMapping: Readonly<Record<string, string>>;
  readonly dependsOn: readonly string[];
  readonly retryPolicy: RetryPolicy;
  readonly timeout: string;
  readonly compensationAction?: string | undefined;
}

export interface WorkflowReactFlowNode {
  readonly id: string;
  readonly type: 'workflowStep';
  readonly position: { readonly x: number; readonly y: number };
  readonly data: {
    readonly stepId: string;
    readonly agentId: string;
    readonly toolId?: string | undefined;
    readonly timeout: string;
    readonly retryPolicy: RetryPolicy;
    readonly compensationAction?: string | undefined;
    readonly level: number;
    readonly dependsOn: readonly string[];
  };
}

export interface WorkflowReactFlowEdge {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly type: 'smoothstep';
  readonly animated: boolean;
}

export interface WorkflowVisualizationGraph {
  readonly nodes: readonly WorkflowReactFlowNode[];
  readonly edges: readonly WorkflowReactFlowEdge[];
  readonly topologicalOrder: readonly string[];
}

export type WorkflowDagValidationResult =
  | {
      readonly valid: true;
      readonly topologicalOrder: readonly string[];
      readonly levels: Readonly<Record<string, number>>;
    }
  | {
      readonly valid: false;
      readonly errors: readonly string[];
      readonly cyclePath?: readonly string[] | undefined;
    };

/**
 * Validate workflow DAG integrity:
 * - Unique stepIds
 * - All dependsOn targets exist in the workflow
 * - No self-dependencies or directed cycles (Kahn topological sort)
 */
export function validateWorkflowDag(
  steps: readonly WorkflowStepDefinition[]
): WorkflowDagValidationResult {
  const errors: string[] = [];
  if (steps.length === 0) {
    return { valid: false, errors: ['Workflow must contain at least one step'] };
  }

  const stepMap = new Map<string, WorkflowStepDefinition>();
  for (const step of steps) {
    const id = step.stepId.trim();
    if (id.length === 0) {
      errors.push('Step stepId must be a non-empty string');
      continue;
    }
    if (stepMap.has(id)) {
      errors.push(`Duplicate stepId "${id}" found in workflow steps`);
      continue;
    }
    stepMap.set(id, step);
  }

  const dependents = new Map<string, string[]>();
  const inDegree = new Map<string, number>();

  for (const id of stepMap.keys()) {
    dependents.set(id, []);
    inDegree.set(id, 0);
  }

  for (const [stepId, step] of stepMap.entries()) {
    const seenDeps = new Set<string>();
    for (const rawDep of step.dependsOn) {
      const dep = rawDep.trim();
      if (dep === stepId) {
        errors.push(`Step "${stepId}" cannot depend on itself`);
        continue;
      }
      if (!stepMap.has(dep)) {
        errors.push(`Step "${stepId}" depends on unknown step "${dep}"`);
        continue;
      }
      if (seenDeps.has(dep)) {
        continue;
      }
      seenDeps.add(dep);
      dependents.get(dep)?.push(stepId);
      inDegree.set(stepId, (inDegree.get(stepId) ?? 0) + 1);
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  // Deterministic Kahn's topological traversal + longest-path level calculation
  const queue: string[] = [];
  const levels: Record<string, number> = {};
  for (const [stepId, degree] of inDegree.entries()) {
    if (degree === 0) {
      queue.push(stepId);
      levels[stepId] = 0;
    }
  }

  const topologicalOrder: string[] = [];
  let cursor = 0;
  while (cursor < queue.length) {
    const current = queue[cursor];
    cursor += 1;
    if (current === undefined) {
      break;
    }
    topologicalOrder.push(current);
    const currentLevel = levels[current] ?? 0;

    for (const next of dependents.get(current) ?? []) {
      const nextLevel = Math.max(levels[next] ?? 0, currentLevel + 1);
      levels[next] = nextLevel;
      const updatedDegree = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, updatedDegree);
      if (updatedDegree === 0) {
        queue.push(next);
      }
    }
  }

  if (topologicalOrder.length !== stepMap.size) {
    const cycleNodes = Array.from(inDegree.entries())
      .filter(([, deg]) => deg > 0)
      .map(([id]) => id);
    return {
      valid: false,
      errors: [`Workflow contains a circular dependency involving steps: ${cycleNodes.join(', ')}`],
      cyclePath: cycleNodes,
    };
  }

  return {
    valid: true,
    topologicalOrder,
    levels,
  };
}

/**
 * Generate React Flow nodes and edges from a validated workflow DAG.
 */
export function buildWorkflowVisualization(
  steps: readonly WorkflowStepDefinition[]
): WorkflowVisualizationGraph {
  const dag = validateWorkflowDag(steps);
  if (!dag.valid) {
    throw new Error(
      `Cannot build visualization for invalid workflow DAG: ${dag.errors.join('; ')}`
    );
  }

  const stepById = new Map<string, WorkflowStepDefinition>();
  for (const step of steps) {
    stepById.set(step.stepId.trim(), step);
  }

  const rowsByLevel = new Map<number, number>();
  const nodes: WorkflowReactFlowNode[] = [];
  const edges: WorkflowReactFlowEdge[] = [];

  for (const stepId of dag.topologicalOrder) {
    const step = stepById.get(stepId);
    if (step === undefined) {
      continue;
    }
    const level = dag.levels[stepId] ?? 0;
    const rowIndex = rowsByLevel.get(level) ?? 0;
    rowsByLevel.set(level, rowIndex + 1);

    nodes.push({
      id: stepId,
      type: 'workflowStep',
      position: {
        x: level * 280,
        y: rowIndex * 140,
      },
      data: {
        stepId,
        agentId: step.agentId,
        ...(step.toolId !== undefined ? { toolId: step.toolId } : {}),
        timeout: step.timeout,
        retryPolicy: step.retryPolicy,
        ...(step.compensationAction !== undefined
          ? { compensationAction: step.compensationAction }
          : {}),
        level,
        dependsOn: [...step.dependsOn],
      },
    });

    for (const dep of step.dependsOn) {
      const sourceId = dep.trim();
      edges.push({
        id: `${sourceId}->${stepId}`,
        source: sourceId,
        target: stepId,
        type: 'smoothstep',
        animated: false,
      });
    }
  }

  return {
    nodes,
    edges,
    topologicalOrder: dag.topologicalOrder,
  };
}

export interface WorkflowStepDiffItem {
  readonly stepId: string;
  readonly changedFields: readonly string[];
  readonly before: WorkflowStepDefinition;
  readonly after: WorkflowStepDefinition;
}

export interface WorkflowVersionDiff {
  readonly workflowId: WorkflowId;
  readonly fromVersionId: WorkflowVersionId;
  readonly toVersionId: WorkflowVersionId;
  readonly fromVersionNumber: number;
  readonly toVersionNumber: number;
  readonly changed: boolean;
  readonly metadata: {
    readonly nameChanged: boolean;
    readonly fromName: string;
    readonly toName: string;
    readonly descriptionChanged: boolean;
    readonly fromDescription: string;
    readonly toDescription: string;
  };
  readonly triggers: {
    readonly added: readonly WorkflowTrigger[];
    readonly removed: readonly WorkflowTrigger[];
  };
  readonly steps: {
    readonly added: readonly WorkflowStepDefinition[];
    readonly removed: readonly WorkflowStepDefinition[];
    readonly modified: readonly WorkflowStepDiffItem[];
  };
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(',')}]`;
  }
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * Compute deterministic structural diff between two immutable WorkflowVersion snapshots.
 */
export function diffWorkflowDefinitions(
  fromVersion: WorkflowVersion,
  toVersion: WorkflowVersion
): WorkflowVersionDiff {
  const fromSteps = new Map<string, WorkflowStepDefinition>(
    fromVersion.steps.map((s) => [s.stepId, s])
  );
  const toSteps = new Map<string, WorkflowStepDefinition>(
    toVersion.steps.map((s) => [s.stepId, s])
  );

  const addedSteps: WorkflowStepDefinition[] = [];
  const removedSteps: WorkflowStepDefinition[] = [];
  const modifiedSteps: WorkflowStepDiffItem[] = [];

  for (const [stepId, afterStep] of toSteps.entries()) {
    const beforeStep = fromSteps.get(stepId);
    if (beforeStep === undefined) {
      addedSteps.push(afterStep);
      continue;
    }

    const changedFields: string[] = [];
    if (beforeStep.agentId !== afterStep.agentId) changedFields.push('agentId');
    if (beforeStep.toolId !== afterStep.toolId) changedFields.push('toolId');
    if (stableJson(beforeStep.inputMapping) !== stableJson(afterStep.inputMapping)) {
      changedFields.push('inputMapping');
    }
    if (stableJson(beforeStep.outputMapping) !== stableJson(afterStep.outputMapping)) {
      changedFields.push('outputMapping');
    }
    if (stableJson(beforeStep.dependsOn) !== stableJson(afterStep.dependsOn)) {
      changedFields.push('dependsOn');
    }
    if (stableJson(beforeStep.retryPolicy) !== stableJson(afterStep.retryPolicy)) {
      changedFields.push('retryPolicy');
    }
    if (beforeStep.timeout !== afterStep.timeout) changedFields.push('timeout');
    if (beforeStep.compensationAction !== afterStep.compensationAction) {
      changedFields.push('compensationAction');
    }

    if (changedFields.length > 0) {
      modifiedSteps.push({
        stepId,
        changedFields,
        before: beforeStep,
        after: afterStep,
      });
    }
  }

  for (const [stepId, beforeStep] of fromSteps.entries()) {
    if (!toSteps.has(stepId)) {
      removedSteps.push(beforeStep);
    }
  }

  const fromTriggerSet = new Set(fromVersion.triggers.map(stableJson));
  const toTriggerSet = new Set(toVersion.triggers.map(stableJson));
  const addedTriggers = toVersion.triggers.filter((t) => !fromTriggerSet.has(stableJson(t)));
  const removedTriggers = fromVersion.triggers.filter((t) => !toTriggerSet.has(stableJson(t)));

  const nameChanged = fromVersion.name !== toVersion.name;
  const descriptionChanged = fromVersion.description !== toVersion.description;

  const changed =
    nameChanged ||
    descriptionChanged ||
    addedTriggers.length > 0 ||
    removedTriggers.length > 0 ||
    addedSteps.length > 0 ||
    removedSteps.length > 0 ||
    modifiedSteps.length > 0;

  return {
    workflowId: toVersion.workflowId,
    fromVersionId: fromVersion.id,
    toVersionId: toVersion.id,
    fromVersionNumber: fromVersion.versionNumber,
    toVersionNumber: toVersion.versionNumber,
    changed,
    metadata: {
      nameChanged,
      fromName: fromVersion.name,
      toName: toVersion.name,
      descriptionChanged,
      fromDescription: fromVersion.description,
      toDescription: toVersion.description,
    },
    triggers: {
      added: addedTriggers,
      removed: removedTriggers,
    },
    steps: {
      added: addedSteps,
      removed: removedSteps,
      modified: modifiedSteps,
    },
  };
}

export interface WorkflowTrigger {
  readonly type: 'webhook' | 'schedule' | 'manual';
  readonly config: Readonly<Record<string, string>>;
}

export interface Workflow {
  readonly id: WorkflowId;
  readonly organizationId: OrganizationId;
  readonly name: string;
  readonly description: string;
  readonly status: WorkflowStatus;
  readonly version: number;
  readonly steps: readonly WorkflowStepDefinition[];
  readonly triggers: readonly WorkflowTrigger[];
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface WorkflowVersion {
  readonly id: WorkflowVersionId;
  readonly workflowId: WorkflowId;
  readonly organizationId: OrganizationId;
  readonly versionNumber: number;
  readonly name: string;
  readonly description: string;
  readonly steps: readonly WorkflowStepDefinition[];
  readonly triggers: readonly WorkflowTrigger[];
  readonly createdBy: UserId;
  readonly createdAt: Date;
}

export type WorkflowLifecycleState =
  | { readonly status: 'draft'; readonly editable: true }
  | { readonly status: 'active'; readonly editable: false; readonly activatedAt: Date }
  | { readonly status: 'archived'; readonly editable: false; readonly archivedAt: Date };

const VALID_WORKFLOW_TRANSITIONS: Readonly<Record<WorkflowStatus, readonly WorkflowStatus[]>> = {
  draft: ['active', 'archived'],
  active: ['archived'],
  archived: ['draft'],
};

export function canTransitionWorkflowStatus(from: WorkflowStatus, to: WorkflowStatus): boolean {
  return VALID_WORKFLOW_TRANSITIONS[from].includes(to);
}

export function transitionWorkflowStatus(
  current: WorkflowLifecycleState,
  target: WorkflowStatus,
  timestamp: Date
): TransitionResult<WorkflowLifecycleState> {
  if (!canTransitionWorkflowStatus(current.status, target)) {
    return {
      ok: false,
      reason: `Invalid workflow status transition from "${current.status}" to "${target}".`,
    };
  }

  if (target === 'draft') {
    return { ok: true, state: { status: 'draft', editable: true } };
  }

  if (target === 'active') {
    return { ok: true, state: { status: 'active', editable: false, activatedAt: timestamp } };
  }

  return { ok: true, state: { status: 'archived', editable: false, archivedAt: timestamp } };
}
