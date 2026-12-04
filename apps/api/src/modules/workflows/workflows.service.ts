/**
 * @nexus/api - Workflows Definition, DAG Validation & Versioning Service
 * Phase 16 & Phase 17: DAG validation, immutable workflow snapshots, promotion, rollback, and diffs
 */

import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';

import {
  type CreateWorkflowRequestDTO,
  type DiffWorkflowVersionsQueryDTO,
  type ListWorkflowsQueryDTO,
  type RollbackWorkflowRequestDTO,
  type UpdateWorkflowRequestDTO,
  type WorkflowResponseDTO,
  type WorkflowStepDTO,
  type WorkflowVersionDiffResponseDTO,
  type WorkflowVersionResponseDTO,
  UUIDSchema,
} from '@nexus/contracts';
import { Observability } from '@nexus/observability';
import {
  type AuthenticatedUser,
  type WorkflowStepDefinition,
  type WorkflowVersion,
  asAgentId,
  asOrganizationId,
  asToolId,
  asUserId,
  asWorkflowId,
  asWorkflowVersionId,
  buildWorkflowVisualization,
  diffWorkflowDefinitions,
  validateWorkflowDag,
} from '@nexus/shared';

import { AgentsStore } from '../agents/agents.store';
import { ToolsService } from '../tools/tools.service';

import { type WorkflowRecord, type WorkflowVersionRecord, WorkflowsStore } from './workflows.store';

function validateUuidOrThrow(value: string, label: string): string {
  const parsed = UUIDSchema.safeParse(value);
  if (!parsed.success) {
    throw new BadRequestException(`${label} must be a valid UUID`);
  }
  return parsed.data;
}

export function toDomainWorkflowSteps(
  steps: readonly WorkflowStepDTO[]
): readonly WorkflowStepDefinition[] {
  return steps.map((step) => ({
    stepId: step.stepId.trim(),
    agentId: asAgentId(step.agentId),
    ...(step.toolId !== undefined ? { toolId: asToolId(step.toolId) } : {}),
    inputMapping: { ...step.inputMapping },
    outputMapping: { ...step.outputMapping },
    dependsOn: step.dependsOn.map((dep) => dep.trim()),
    retryPolicy: { ...step.retryPolicy },
    timeout: step.timeout,
    ...(step.compensationAction !== undefined
      ? { compensationAction: step.compensationAction }
      : {}),
  }));
}

function toContractSteps(steps: readonly WorkflowStepDefinition[]): WorkflowStepDTO[] {
  return steps.map((step) => ({
    stepId: step.stepId,
    agentId: step.agentId,
    ...(step.toolId !== undefined ? { toolId: step.toolId } : {}),
    inputMapping: { ...step.inputMapping },
    outputMapping: { ...step.outputMapping },
    dependsOn: [...step.dependsOn],
    retryPolicy: { ...step.retryPolicy },
    timeout: step.timeout,
    ...(step.compensationAction !== undefined
      ? { compensationAction: step.compensationAction }
      : {}),
  }));
}

function toDomainWorkflowVersion(record: WorkflowVersionRecord): WorkflowVersion {
  return {
    id: asWorkflowVersionId(record.id),
    workflowId: asWorkflowId(record.workflowId),
    organizationId: asOrganizationId(record.organizationId),
    versionNumber: record.versionNumber,
    name: record.name,
    description: record.description,
    steps: record.steps,
    triggers: record.triggers,
    createdBy: asUserId(record.createdBy),
    createdAt: record.createdAt,
  };
}

function toWorkflowVersionResponse(
  record: WorkflowVersionRecord,
  activeVersionId: string | null
): WorkflowVersionResponseDTO {
  return {
    id: record.id,
    workflowId: record.workflowId,
    organizationId: record.organizationId,
    versionNumber: record.versionNumber,
    isActive: activeVersionId === record.id,
    name: record.name,
    description: record.description,
    steps: toContractSteps(record.steps),
    triggers: record.triggers.map((trigger) => ({
      type: trigger.type,
      config: { ...trigger.config },
    })),
    createdBy: record.createdBy,
    createdAt: record.createdAt.toISOString(),
  };
}

export function toWorkflowResponse(
  record: WorkflowRecord,
  includeVisualization = false
): WorkflowResponseDTO {
  const graph = includeVisualization ? buildWorkflowVisualization(record.steps) : undefined;
  const visualization =
    graph !== undefined
      ? {
          nodes: graph.nodes.map((node) => ({
            ...node,
            position: { ...node.position },
            data: {
              ...node.data,
              retryPolicy: { ...node.data.retryPolicy },
              dependsOn: [...node.data.dependsOn],
            },
          })),
          edges: graph.edges.map((edge) => ({ ...edge })),
          topologicalOrder: [...graph.topologicalOrder],
        }
      : undefined;

  return {
    id: record.id,
    organizationId: record.organizationId,
    name: record.name,
    description: record.description,
    status: record.status,
    steps: toContractSteps(record.steps),
    triggers: record.triggers.map((trigger) => ({
      type: trigger.type,
      config: { ...trigger.config },
    })),
    version: record.version,
    ...(record.activeVersionId !== null ? { activeVersionId: record.activeVersionId } : {}),
    ...(visualization !== undefined ? { visualization } : {}),
    createdBy: record.createdBy,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

@Injectable()
export class WorkflowsService {
  private readonly observability = new Observability();

  constructor(
    private readonly workflowsStore: WorkflowsStore,
    private readonly agentsStore: AgentsStore,
    private readonly toolsService: ToolsService
  ) {}

  private async validateDagAndReferences(
    organizationId: string,
    steps: readonly WorkflowStepDefinition[]
  ): Promise<void> {
    const dagCheck = validateWorkflowDag(steps);
    if (!dagCheck.valid) {
      throw new BadRequestException({
        status: 'error',
        message: 'Workflow DAG validation failed',
        code: 'WORKFLOW_DAG_VALIDATION_ERROR',
        details: dagCheck.errors,
      });
    }

    const uniqueAgentIds = Array.from(new Set(steps.map((s) => s.agentId)));
    const uniqueToolIds = Array.from(
      new Set(
        steps.map((s) => s.toolId).filter((id): id is NonNullable<typeof id> => id !== undefined)
      )
    );

    await Promise.all([
      ...uniqueAgentIds.map(async (agentId) => {
        const agent = await this.agentsStore.findAgentByIdScoped(organizationId, agentId);
        if (agent === undefined) {
          throw new BadRequestException(
            `Workflow step references unknown agent "${agentId}" in active organization`
          );
        }
      }),
      ...uniqueToolIds.map(async (toolId) => {
        try {
          await this.toolsService.getTool(organizationId, toolId);
        } catch (error: unknown) {
          if (error instanceof NotFoundException) {
            throw new BadRequestException(
              `Workflow step references unknown tool "${toolId}" in registry`
            );
          }
          throw error;
        }
      }),
    ]);
  }

  async createWorkflow(
    actor: AuthenticatedUser,
    input: CreateWorkflowRequestDTO
  ): Promise<WorkflowResponseDTO> {
    const domainSteps = toDomainWorkflowSteps(input.steps);
    await this.validateDagAndReferences(actor.organizationId, domainSteps);

    const created = await this.workflowsStore.createWorkflowScoped({
      organizationId: actor.organizationId,
      name: input.name.trim(),
      description: input.description,
      steps: domainSteps,
      triggers: input.triggers.map((t) => ({ type: t.type, config: { ...t.config } })),
      createdBy: actor.userId,
    });

    this.observability.createSpan('workflow.create', {
      workflowId: asWorkflowId(created.id),
      ...(created.activeVersionId !== null
        ? { workflowVersionId: asWorkflowVersionId(created.activeVersionId) }
        : {}),
      organizationId: asOrganizationId(actor.organizationId),
      actorType: 'user',
    });

    return toWorkflowResponse(created, true);
  }

  async listWorkflows(
    organizationId: string,
    query: ListWorkflowsQueryDTO = {}
  ): Promise<readonly WorkflowResponseDTO[]> {
    const list = await this.workflowsStore.listWorkflowsScoped(organizationId, {
      status: query.status,
      search: query.search,
    });
    return list.map((record) => toWorkflowResponse(record, false));
  }

  async getWorkflow(organizationId: string, workflowId: string): Promise<WorkflowResponseDTO> {
    const validId = validateUuidOrThrow(workflowId, 'Workflow identifier');
    const existing = await this.workflowsStore.findWorkflowByIdScoped(organizationId, validId);
    if (existing === undefined) {
      throw new NotFoundException(`Workflow "${validId}" not found in active organization`);
    }

    return toWorkflowResponse(existing, true);
  }

  async updateWorkflow(
    actor: AuthenticatedUser,
    workflowId: string,
    patch: UpdateWorkflowRequestDTO
  ): Promise<WorkflowResponseDTO> {
    const validId = validateUuidOrThrow(workflowId, 'Workflow identifier');
    const existing = await this.workflowsStore.findWorkflowByIdScoped(
      actor.organizationId,
      validId
    );
    if (existing === undefined) {
      throw new NotFoundException(`Workflow "${validId}" not found in active organization`);
    }

    const nextName = patch.name !== undefined ? patch.name.trim() : existing.name;
    const nextDescription = patch.description ?? existing.description;
    const nextSteps =
      patch.steps !== undefined ? toDomainWorkflowSteps(patch.steps) : existing.steps;
    const nextTriggers =
      patch.triggers !== undefined
        ? patch.triggers.map((t) => ({ type: t.type, config: { ...t.config } }))
        : existing.triggers;

    await this.validateDagAndReferences(actor.organizationId, nextSteps);

    const updated = await this.workflowsStore.createWorkflowVersionScoped({
      organizationId: actor.organizationId,
      workflowId: validId,
      name: nextName,
      description: nextDescription,
      steps: nextSteps,
      triggers: nextTriggers,
      createdBy: actor.userId,
    });
    if (updated === undefined) {
      throw new NotFoundException(`Workflow "${validId}" not found in active organization`);
    }

    this.observability.createSpan('workflow.version.create', {
      workflowId: asWorkflowId(validId),
      ...(updated.activeVersionId !== null
        ? { workflowVersionId: asWorkflowVersionId(updated.activeVersionId) }
        : {}),
      organizationId: asOrganizationId(actor.organizationId),
      actorType: 'user',
    });

    return toWorkflowResponse(updated, true);
  }

  async listWorkflowVersions(
    organizationId: string,
    workflowId: string
  ): Promise<readonly WorkflowVersionResponseDTO[]> {
    const validId = validateUuidOrThrow(workflowId, 'Workflow identifier');
    const workflow = await this.workflowsStore.findWorkflowByIdScoped(organizationId, validId);
    if (workflow === undefined) {
      throw new NotFoundException(`Workflow "${validId}" not found in active organization`);
    }

    const versions = await this.workflowsStore.listWorkflowVersionsScoped(organizationId, validId);
    return versions.map((version) => toWorkflowVersionResponse(version, workflow.activeVersionId));
  }

  async getWorkflowVersion(
    organizationId: string,
    workflowId: string,
    versionId: string
  ): Promise<WorkflowVersionResponseDTO> {
    const validId = validateUuidOrThrow(workflowId, 'Workflow identifier');
    const workflow = await this.workflowsStore.findWorkflowByIdScoped(organizationId, validId);
    if (workflow === undefined) {
      throw new NotFoundException(`Workflow "${validId}" not found in active organization`);
    }

    const version = await this.workflowsStore.findWorkflowVersionByIdOrNumberScoped(
      organizationId,
      validId,
      versionId
    );
    if (version === undefined) {
      throw new NotFoundException(`Version "${versionId}" not found for workflow "${validId}"`);
    }

    return toWorkflowVersionResponse(version, workflow.activeVersionId);
  }

  async promoteWorkflowVersion(
    actor: AuthenticatedUser,
    workflowId: string,
    versionId: string
  ): Promise<WorkflowResponseDTO> {
    const validId = validateUuidOrThrow(workflowId, 'Workflow identifier');
    const validVersionId = validateUuidOrThrow(versionId, 'Workflow version identifier');

    const workflow = await this.workflowsStore.findWorkflowByIdScoped(
      actor.organizationId,
      validId
    );
    if (workflow === undefined) {
      throw new NotFoundException(`Workflow "${validId}" not found in active organization`);
    }

    const sourceVersion = await this.workflowsStore.findWorkflowVersionByIdOrNumberScoped(
      actor.organizationId,
      validId,
      validVersionId
    );
    if (sourceVersion === undefined) {
      throw new NotFoundException(
        `Version "${validVersionId}" not found for workflow "${validId}"`
      );
    }

    await this.validateDagAndReferences(actor.organizationId, sourceVersion.steps);

    const promoted = await this.workflowsStore.createWorkflowVersionScoped({
      organizationId: actor.organizationId,
      workflowId: validId,
      name: sourceVersion.name,
      description: sourceVersion.description,
      steps: sourceVersion.steps,
      triggers: sourceVersion.triggers,
      createdBy: actor.userId,
      nextStatus: 'active',
    });
    if (promoted === undefined) {
      throw new NotFoundException(`Workflow "${validId}" not found in active organization`);
    }

    this.observability.createSpan('workflow.version.promote', {
      workflowId: asWorkflowId(validId),
      ...(promoted.activeVersionId !== null
        ? { workflowVersionId: asWorkflowVersionId(promoted.activeVersionId) }
        : {}),
      organizationId: asOrganizationId(actor.organizationId),
      actorType: 'user',
    });

    return toWorkflowResponse(promoted, true);
  }

  async rollbackWorkflow(
    actor: AuthenticatedUser,
    workflowId: string,
    input: RollbackWorkflowRequestDTO
  ): Promise<WorkflowResponseDTO> {
    const validId = validateUuidOrThrow(workflowId, 'Workflow identifier');
    const workflow = await this.workflowsStore.findWorkflowByIdScoped(
      actor.organizationId,
      validId
    );
    if (workflow === undefined) {
      throw new NotFoundException(`Workflow "${validId}" not found in active organization`);
    }

    const targetRef =
      input.targetVersionId ??
      (input.targetVersionNumber !== undefined ? String(input.targetVersionNumber) : '');
    const targetVersion = await this.workflowsStore.findWorkflowVersionByIdOrNumberScoped(
      actor.organizationId,
      validId,
      targetRef
    );
    if (targetVersion === undefined) {
      throw new NotFoundException(
        `Rollback target version "${targetRef}" not found for workflow "${validId}"`
      );
    }

    await this.validateDagAndReferences(actor.organizationId, targetVersion.steps);

    const rolledBack = await this.workflowsStore.createWorkflowVersionScoped({
      organizationId: actor.organizationId,
      workflowId: validId,
      name: targetVersion.name,
      description: targetVersion.description,
      steps: targetVersion.steps,
      triggers: targetVersion.triggers,
      createdBy: actor.userId,
    });
    if (rolledBack === undefined) {
      throw new NotFoundException(`Workflow "${validId}" not found in active organization`);
    }

    this.observability.createSpan('workflow.version.rollback', {
      workflowId: asWorkflowId(validId),
      ...(rolledBack.activeVersionId !== null
        ? { workflowVersionId: asWorkflowVersionId(rolledBack.activeVersionId) }
        : {}),
      organizationId: asOrganizationId(actor.organizationId),
      actorType: 'user',
    });

    return toWorkflowResponse(rolledBack, true);
  }

  async diffWorkflowVersions(
    organizationId: string,
    workflowId: string,
    query: DiffWorkflowVersionsQueryDTO
  ): Promise<WorkflowVersionDiffResponseDTO> {
    const validId = validateUuidOrThrow(workflowId, 'Workflow identifier');
    const workflow = await this.workflowsStore.findWorkflowByIdScoped(organizationId, validId);
    if (workflow === undefined) {
      throw new NotFoundException(`Workflow "${validId}" not found in active organization`);
    }

    const [fromRecord, toRecord] = await Promise.all([
      this.workflowsStore.findWorkflowVersionByIdOrNumberScoped(
        organizationId,
        validId,
        query.from
      ),
      this.workflowsStore.findWorkflowVersionByIdOrNumberScoped(organizationId, validId, query.to),
    ]);

    if (fromRecord === undefined) {
      throw new NotFoundException(`Source version "${query.from}" not found for workflow`);
    }
    if (toRecord === undefined) {
      throw new NotFoundException(`Target version "${query.to}" not found for workflow`);
    }

    const diff = diffWorkflowDefinitions(
      toDomainWorkflowVersion(fromRecord),
      toDomainWorkflowVersion(toRecord)
    );

    return {
      workflowId: diff.workflowId,
      fromVersionId: diff.fromVersionId,
      toVersionId: diff.toVersionId,
      fromVersionNumber: diff.fromVersionNumber,
      toVersionNumber: diff.toVersionNumber,
      changed: diff.changed,
      metadata: { ...diff.metadata },
      triggers: {
        added: diff.triggers.added.map((t) => ({ type: t.type, config: { ...t.config } })),
        removed: diff.triggers.removed.map((t) => ({ type: t.type, config: { ...t.config } })),
      },
      steps: {
        added: toContractSteps(diff.steps.added),
        removed: toContractSteps(diff.steps.removed),
        modified: diff.steps.modified.map((m) => ({
          stepId: m.stepId,
          changedFields: [...m.changedFields],
          before: toContractSteps([m.before])[0] as WorkflowStepDTO,
          after: toContractSteps([m.after])[0] as WorkflowStepDTO,
        })),
      },
    };
  }

  async assertWorkflowVersionExists(
    organizationId: string,
    workflowVersionId: string
  ): Promise<WorkflowVersionRecord> {
    const validVersionId = validateUuidOrThrow(workflowVersionId, 'workflowVersionId');
    const version = await this.workflowsStore.findWorkflowVersionGlobalScoped(
      organizationId,
      validVersionId
    );
    if (version === undefined) {
      throw new NotFoundException(
        `Immutable workflowVersionId "${validVersionId}" not found in active organization`
      );
    }
    return version;
  }
}
