/**
 * @nexus/api - Workflows Definition & DAG Service
 * Phase 16: DAG cycle detection, agent/tool binding validation, and React Flow visualization
 */

import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';

import {
  type CreateWorkflowRequestDTO,
  type ListWorkflowsQueryDTO,
  type WorkflowResponseDTO,
  type WorkflowStepDTO,
  UUIDSchema,
} from '@nexus/contracts';
import { Observability } from '@nexus/observability';
import {
  type AuthenticatedUser,
  type WorkflowStepDefinition,
  asAgentId,
  asOrganizationId,
  asToolId,
  asWorkflowId,
  buildWorkflowVisualization,
  validateWorkflowDag,
} from '@nexus/shared';

import { AgentsStore } from '../agents/agents.store';
import { ToolsService } from '../tools/tools.service';

import { type WorkflowRecord, WorkflowsStore } from './workflows.store';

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
    steps: record.steps.map((step) => ({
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
    })),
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

  private async validateStepReferences(
    organizationId: string,
    steps: readonly WorkflowStepDefinition[]
  ): Promise<void> {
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
    const dagCheck = validateWorkflowDag(domainSteps);
    if (!dagCheck.valid) {
      throw new BadRequestException({
        status: 'error',
        message: 'Workflow DAG validation failed',
        code: 'WORKFLOW_DAG_VALIDATION_ERROR',
        details: dagCheck.errors,
      });
    }

    await this.validateStepReferences(actor.organizationId, domainSteps);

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
}
