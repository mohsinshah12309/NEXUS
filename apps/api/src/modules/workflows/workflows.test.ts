import crypto from 'node:crypto';

import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import {
  type AgentEvaluationMetrics,
  type AgentStatus,
  BUILTIN_TOOL_IDS,
  asOrganizationId,
  asUserId,
} from '@nexus/shared';

import {
  type AgentCredentialRecord,
  type AgentRecord,
  type AgentToolPermissionRecord,
  AgentsStore,
  type CreateAgentCredentialRecordInput,
  type CreateAgentRecordInput,
  type ListAgentsFilter,
  type PagedAgentsResult,
  type UpdateDraftAgentInput,
} from '../agents/agents.store';
import { ToolsService } from '../tools/tools.service';
import { type CreateToolRecordInput, type ToolRecord, ToolsStore } from '../tools/tools.store';

import { WorkflowsService } from './workflows.service';
import {
  type CreateWorkflowRecordInput,
  type CreateWorkflowVersionInput,
  type ListWorkflowsFilter,
  type WorkflowRecord,
  type WorkflowVersionRecord,
  WorkflowsStore,
} from './workflows.store';

class InMemoryWorkflowsStore extends WorkflowsStore {
  readonly workflows = new Map<string, WorkflowRecord>();
  readonly versions = new Map<string, WorkflowVersionRecord[]>();

  async createWorkflowScoped(input: CreateWorkflowRecordInput): Promise<WorkflowRecord> {
    const duplicate = Array.from(this.workflows.values()).some(
      (w) =>
        w.organizationId === input.organizationId && w.name === input.name && w.deletedAt === null
    );
    if (duplicate) {
      throw new ConflictException(`Workflow "${input.name}" already exists in this organization`);
    }

    const now = new Date();
    const workflowId = crypto.randomUUID();
    const versionId = crypto.randomUUID();
    const record: WorkflowRecord = {
      id: workflowId,
      organizationId: input.organizationId,
      name: input.name,
      description: input.description,
      status: 'draft',
      version: 1,
      activeVersionId: versionId,
      steps: input.steps,
      triggers: input.triggers,
      createdBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    this.workflows.set(workflowId, record);
    this.versions.set(workflowId, [
      {
        id: versionId,
        organizationId: input.organizationId,
        workflowId,
        versionNumber: 1,
        name: input.name,
        description: input.description,
        steps: input.steps,
        triggers: input.triggers,
        createdBy: input.createdBy,
        createdAt: now,
      },
    ]);
    return record;
  }

  async listWorkflowsScoped(
    organizationId: string,
    filter?: ListWorkflowsFilter
  ): Promise<readonly WorkflowRecord[]> {
    const q = filter?.search?.trim().toLowerCase() ?? '';
    return Array.from(this.workflows.values()).filter((w) => {
      if (w.organizationId !== organizationId || w.deletedAt !== null) {
        return false;
      }
      if (filter?.status !== undefined && w.status !== filter.status) {
        return false;
      }
      if (
        q.length > 0 &&
        !w.name.toLowerCase().includes(q) &&
        !w.description.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }

  async findWorkflowByIdScoped(
    organizationId: string,
    workflowId: string
  ): Promise<WorkflowRecord | undefined> {
    const record = this.workflows.get(workflowId);
    if (
      record === undefined ||
      record.organizationId !== organizationId ||
      record.deletedAt !== null
    ) {
      return undefined;
    }
    return record;
  }

  async createWorkflowVersionScoped(
    input: CreateWorkflowVersionInput
  ): Promise<WorkflowRecord | undefined> {
    const existing = await this.findWorkflowByIdScoped(input.organizationId, input.workflowId);
    if (existing === undefined) {
      return undefined;
    }

    const duplicate = Array.from(this.workflows.values()).some(
      (w) =>
        w.organizationId === input.organizationId &&
        w.name === input.name &&
        w.id !== input.workflowId &&
        w.deletedAt === null
    );
    if (duplicate) {
      throw new ConflictException(`Workflow "${input.name}" already exists in this organization`);
    }

    const list = this.versions.get(input.workflowId) ?? [];
    const maxVer = list.reduce((acc, v) => Math.max(acc, v.versionNumber), 0);
    const nextVersionNumber = maxVer + 1;
    const now = new Date();
    const nextVersionId = crypto.randomUUID();

    const snapshot: WorkflowVersionRecord = {
      id: nextVersionId,
      organizationId: input.organizationId,
      workflowId: input.workflowId,
      versionNumber: nextVersionNumber,
      name: input.name,
      description: input.description,
      steps: input.steps,
      triggers: input.triggers,
      createdBy: input.createdBy,
      createdAt: now,
    };
    this.versions.set(input.workflowId, [snapshot, ...list]);

    const updated: WorkflowRecord = {
      ...existing,
      name: input.name,
      description: input.description,
      status: input.nextStatus ?? existing.status,
      version: nextVersionNumber,
      activeVersionId: nextVersionId,
      steps: input.steps,
      triggers: input.triggers,
      updatedAt: now,
    };
    this.workflows.set(input.workflowId, updated);
    return updated;
  }

  async listWorkflowVersionsScoped(
    organizationId: string,
    workflowId: string
  ): Promise<readonly WorkflowVersionRecord[]> {
    return (this.versions.get(workflowId) ?? [])
      .filter((v) => v.organizationId === organizationId)
      .sort((a, b) => b.versionNumber - a.versionNumber);
  }

  async findWorkflowVersionByIdOrNumberScoped(
    organizationId: string,
    workflowId: string,
    idOrNumber: string
  ): Promise<WorkflowVersionRecord | undefined> {
    const list = (this.versions.get(workflowId) ?? []).filter(
      (v) => v.organizationId === organizationId
    );
    return list.find((v) => v.id === idOrNumber || String(v.versionNumber) === idOrNumber);
  }

  async findWorkflowVersionGlobalScoped(
    organizationId: string,
    workflowVersionId: string
  ): Promise<WorkflowVersionRecord | undefined> {
    for (const list of this.versions.values()) {
      const match = list.find(
        (v) => v.organizationId === organizationId && v.id === workflowVersionId
      );
      if (match !== undefined) {
        return match;
      }
    }
    return undefined;
  }
}

class MinimalAgentsStore extends AgentsStore {
  readonly agents = new Map<string, AgentRecord>();

  seedAgent(organizationId: string, id: string): void {
    const now = new Date();
    this.agents.set(id, {
      id,
      organizationId,
      name: `Agent-${id.slice(0, 6)}`,
      description: 'Test agent',
      prompt: '',
      status: 'draft',
      version: 1,
      modelConfig: { provider: 'ollama', model: 'llama3.1:8b', temperature: 0.1, maxTokens: 1024 },
      toolPermissions: [],
      scopes: [],
      budgetLimit: 10,
      evaluationSummary: {},
      createdBy: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });
  }

  async createAgentScoped(_input: CreateAgentRecordInput): Promise<AgentRecord> {
    throw new Error('Not needed');
  }
  async listAgentsPagedScoped(
    _orgId: string,
    _filter: ListAgentsFilter
  ): Promise<PagedAgentsResult> {
    return { items: [], total: 0 };
  }
  async findAgentByIdScoped(orgId: string, agentId: string): Promise<AgentRecord | undefined> {
    const a = this.agents.get(agentId);
    return a !== undefined && a.organizationId === orgId && a.deletedAt === null ? a : undefined;
  }
  async updateDraftAgentScoped(_input: UpdateDraftAgentInput): Promise<AgentRecord | undefined> {
    return undefined;
  }
  async updateEvaluationSummaryScoped(
    _orgId: string,
    _agentId: string,
    _summary: AgentEvaluationMetrics
  ): Promise<AgentRecord | undefined> {
    return undefined;
  }
  async promoteAgentScoped(_input: {
    readonly organizationId: string;
    readonly agentId: string;
    readonly targetStatus: AgentStatus;
    readonly nextVersion: number;
    readonly actorUserId: string;
  }): Promise<AgentRecord | undefined> {
    return undefined;
  }
  async softDeleteAgentScoped(): Promise<AgentRecord | undefined> {
    return undefined;
  }
  async setAgentToolPermissionsScoped(): Promise<readonly AgentToolPermissionRecord[] | undefined> {
    return undefined;
  }
  async listAgentToolPermissionsScoped(): Promise<readonly AgentToolPermissionRecord[]> {
    return [];
  }
  async createAgentCredentialScoped(
    _input: CreateAgentCredentialRecordInput
  ): Promise<AgentCredentialRecord> {
    throw new Error('Not needed');
  }
  async findAgentCredentialByTokenHash(): Promise<AgentCredentialRecord | undefined> {
    return undefined;
  }
  async listAgentCredentialsScoped(): Promise<readonly AgentCredentialRecord[]> {
    return [];
  }
  async revokeAgentCredentialScoped(): Promise<AgentCredentialRecord | undefined> {
    return undefined;
  }
}

class EmptyToolsStore extends ToolsStore {
  async createToolScoped(_input: CreateToolRecordInput): Promise<ToolRecord> {
    throw new Error('Not needed');
  }
  async listToolsScoped(): Promise<readonly ToolRecord[]> {
    return [];
  }
  async findToolByIdOrNameScoped(): Promise<ToolRecord | undefined> {
    return undefined;
  }
}

describe('Phase 16 Workflows DAG, Visualization & Binding unit tests', () => {
  const orgA = asOrganizationId('11111111-1111-4111-8111-111111111111');
  const orgB = asOrganizationId('22222222-2222-4222-8222-222222222222');
  const userA = asUserId('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  const agentAId = '33333333-3333-4333-8333-333333333333';

  function createFixture(): { readonly service: WorkflowsService } {
    const workflowsStore = new InMemoryWorkflowsStore();
    const agentsStore = new MinimalAgentsStore();
    agentsStore.seedAgent(orgA, agentAId);
    const toolsService = new ToolsService(new EmptyToolsStore());
    return { service: new WorkflowsService(workflowsStore, agentsStore, toolsService) };
  }

  const creator = {
    userId: userA,
    organizationId: orgA,
    email: 'dev@nexus.dev',
    role: 'developer' as const,
  };

  const defaultRetry = { maximumAttempts: 5, initialInterval: '1s', backoffCoefficient: 2 };

  it('creates an acyclic multi-step workflow, rejects duplicates, returns React Flow visualization, and isolates orgs', async () => {
    const { service } = createFixture();

    const created = await service.createWorkflow(creator, {
      name: 'Incident Investigation DAG',
      description: 'Triage then gather logs and deployments in parallel before planning',
      triggers: [{ type: 'webhook', config: { source: 'pagerduty' } }],
      steps: [
        {
          stepId: 'triage',
          agentId: agentAId,
          toolId: BUILTIN_TOOL_IDS['read-deployments'],
          inputMapping: { alert: 'trigger.payload' },
          outputMapping: { service: 'context.service' },
          dependsOn: [],
          retryPolicy: defaultRetry,
          timeout: '30s',
        },
        {
          stepId: 'gather-logs',
          agentId: agentAId,
          toolId: BUILTIN_TOOL_IDS['read-logs'],
          inputMapping: { service: 'context.service' },
          outputMapping: { logs: 'context.logs' },
          dependsOn: ['triage'],
          retryPolicy: defaultRetry,
          timeout: '45s',
        },
        {
          stepId: 'remediate',
          agentId: agentAId,
          toolId: BUILTIN_TOOL_IDS['restart-service'],
          inputMapping: { service: 'context.service' },
          outputMapping: { status: 'result.status' },
          dependsOn: ['gather-logs'],
          retryPolicy: defaultRetry,
          timeout: '60s',
          compensationAction: 'rollback-deployment',
        },
      ],
    });

    expect(created.version).toBe(1);
    expect(created.visualization?.nodes).toHaveLength(3);
    expect(created.visualization?.edges).toHaveLength(2);
    expect(created.visualization?.topologicalOrder).toEqual(['triage', 'gather-logs', 'remediate']);

    const listed = await service.listWorkflows(orgA, { search: 'investigation' });
    expect(listed).toHaveLength(1);

    const fetched = await service.getWorkflow(orgA, created.id);
    expect(fetched.visualization?.nodes[2]?.position.x).toBe(560);

    await expect(service.getWorkflow(orgB, created.id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.createWorkflow(creator, {
        name: 'Incident Investigation DAG',
        description: 'Duplicate name',
        triggers: [{ type: 'manual', config: {} }],
        steps: [
          {
            stepId: 'only',
            agentId: agentAId,
            inputMapping: {},
            outputMapping: {},
            dependsOn: [],
            retryPolicy: defaultRetry,
            timeout: '30s',
          },
        ],
      })
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects circular dependencies, unknown agents, and unknown tools', async () => {
    const { service } = createFixture();

    await expect(
      service.createWorkflow(creator, {
        name: 'Cyclic Flow',
        description: 'Invalid cycle',
        triggers: [{ type: 'manual', config: {} }],
        steps: [
          {
            stepId: 'a',
            agentId: agentAId,
            inputMapping: {},
            outputMapping: {},
            dependsOn: ['b'],
            retryPolicy: defaultRetry,
            timeout: '30s',
          },
          {
            stepId: 'b',
            agentId: agentAId,
            inputMapping: {},
            outputMapping: {},
            dependsOn: ['a'],
            retryPolicy: defaultRetry,
            timeout: '30s',
          },
        ],
      })
    ).rejects.toBeInstanceOf(BadRequestException);

    // Unknown agent
    await expect(
      service.createWorkflow(creator, {
        name: 'Missing Agent Flow',
        description: 'Unknown agent ID',
        triggers: [{ type: 'manual', config: {} }],
        steps: [
          {
            stepId: 'only',
            agentId: '99999999-9999-4999-8999-999999999999',
            inputMapping: {},
            outputMapping: {},
            dependsOn: [],
            retryPolicy: defaultRetry,
            timeout: '30s',
          },
        ],
      })
    ).rejects.toBeInstanceOf(BadRequestException);

    // Unknown tool
    await expect(
      service.createWorkflow(creator, {
        name: 'Missing Tool Flow',
        description: 'Unknown tool ID',
        triggers: [{ type: 'manual', config: {} }],
        steps: [
          {
            stepId: 'only',
            agentId: agentAId,
            toolId: '99999999-9999-4999-8999-999999999999',
            inputMapping: {},
            outputMapping: {},
            dependsOn: [],
            retryPolicy: defaultRetry,
            timeout: '30s',
          },
        ],
      })
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('Phase 17: creates immutable versions on edit, lists history, computes diffs, promotes to active, rolls back safely, and validates immutable execution references', async () => {
    const { service } = createFixture();

    const v1Workflow = await service.createWorkflow(creator, {
      name: 'Versioned Incident Flow',
      description: 'Initial triage workflow',
      triggers: [{ type: 'manual', config: {} }],
      steps: [
        {
          stepId: 'triage',
          agentId: agentAId,
          toolId: BUILTIN_TOOL_IDS['read-logs'],
          inputMapping: {},
          outputMapping: {},
          dependsOn: [],
          retryPolicy: defaultRetry,
          timeout: '30s',
        },
      ],
    });
    const v1Id = v1Workflow.activeVersionId;
    if (v1Id === undefined) throw new Error('Expected activeVersionId');

    // Editing creates v2 without mutating v1
    const v2Workflow = await service.updateWorkflow(creator, v1Workflow.id, {
      description: 'Updated with notification step',
      triggers: [
        { type: 'manual', config: {} },
        { type: 'webhook', config: { source: 'pagerduty' } },
      ],
      steps: [
        {
          stepId: 'triage',
          agentId: agentAId,
          toolId: BUILTIN_TOOL_IDS['read-logs'],
          inputMapping: {},
          outputMapping: {},
          dependsOn: [],
          retryPolicy: defaultRetry,
          timeout: '45s',
        },
        {
          stepId: 'notify',
          agentId: agentAId,
          toolId: BUILTIN_TOOL_IDS['send-notification'],
          inputMapping: {},
          outputMapping: {},
          dependsOn: ['triage'],
          retryPolicy: defaultRetry,
          timeout: '15s',
        },
      ],
    });
    expect(v2Workflow.version).toBe(2);
    const v2Id = v2Workflow.activeVersionId;
    if (v2Id === undefined) throw new Error('Expected v2 activeVersionId');
    expect(v2Id).not.toBe(v1Id);

    const v1Snapshot = await service.getWorkflowVersion(orgA, v1Workflow.id, v1Id);
    expect(v1Snapshot.description).toBe('Initial triage workflow');
    expect(v1Snapshot.steps).toHaveLength(1);
    expect(v1Snapshot.isActive).toBe(false);

    // Version comparison diff
    const diff = await service.diffWorkflowVersions(orgA, v1Workflow.id, {
      from: '1',
      to: '2',
    });
    expect(diff.changed).toBe(true);
    expect(diff.metadata.descriptionChanged).toBe(true);
    expect(diff.steps.added.map((s) => s.stepId)).toEqual(['notify']);
    expect(diff.steps.modified[0]?.changedFields).toEqual(['timeout']);
    expect(diff.triggers.added).toHaveLength(1);

    // Promote v2 creates immutable v3 active snapshot
    const v3Promoted = await service.promoteWorkflowVersion(creator, v1Workflow.id, v2Id);
    expect(v3Promoted.version).toBe(3);
    expect(v3Promoted.status).toBe('active');
    expect(v3Promoted.activeVersionId).not.toBe(v2Id);

    // Rollback to v1 creates immutable v4 restoring v1's steps & description
    const v4Rollback = await service.rollbackWorkflow(creator, v1Workflow.id, {
      targetVersionNumber: 1,
    });
    expect(v4Rollback.version).toBe(4);
    expect(v4Rollback.description).toBe('Initial triage workflow');
    expect(v4Rollback.steps.map((s) => s.stepId)).toEqual(['triage']);

    const versions = await service.listWorkflowVersions(orgA, v1Workflow.id);
    expect(versions.map((v) => v.versionNumber)).toEqual([4, 3, 2, 1]);
    expect(versions.find((v) => v.versionNumber === 4)?.isActive).toBe(true);

    // Executions verify immutable workflowVersionId scoped to active org
    const verifiedV1 = await service.assertWorkflowVersionExists(orgA, v1Id);
    expect(verifiedV1.versionNumber).toBe(1);
    await expect(service.assertWorkflowVersionExists(orgB, v1Id)).rejects.toBeInstanceOf(
      NotFoundException
    );
  });
});
