import { AsyncLocalStorage } from 'node:async_hooks';

import { Observability } from '@nexus/observability';
import { PolicyEngine, authorizeResourceAccess } from '@nexus/policy-engine';
import {
  asAgentId,
  asOrganizationId,
  type PolicyRuleDefinition,
  type Tool,
  type ToolCall,
  type ToolResult,
} from '@nexus/shared';
import { ToolRegistry } from '@nexus/tool-registry';

import type { PostgresQueryExecutor } from './execution-history';
import type { IncidentWorkflowInput } from './incident.activities';

export interface RuntimePermissionSnapshot {
  readonly toolPermissions: readonly string[];
  readonly scopes: readonly string[];
  readonly explicitlyDenied: boolean;
  readonly approvalValid: boolean;
  readonly policies: readonly PolicyRuleDefinition[];
}
export interface RuntimePolicySource {
  load(input: IncidentWorkflowInput, tool: Tool): Promise<RuntimePermissionSnapshot | undefined>;
}

export class PostgresRuntimePolicySource implements RuntimePolicySource {
  constructor(private readonly executor: PostgresQueryExecutor) {}
  async load(
    input: IncidentWorkflowInput,
    tool: Tool
  ): Promise<RuntimePermissionSnapshot | undefined> {
    if (input.agentId === undefined) return undefined;
    const response = await this.executor.query<{
      tool_permissions: string[];
      scopes: string[];
      explicitly_denied: boolean;
      approval_valid: boolean;
      policy_sets: PolicyRuleDefinition[][];
    }>(
      `SELECT a.tool_permissions, a.scopes, (p.allowed = false) AS explicitly_denied,
      EXISTS (SELECT 1 FROM approval_requests ap WHERE ap.id::text = $5
        AND ap.organization_id = a.organization_id AND ap.execution_id::text = $4
        AND ap.status = 'approved' AND ap.revoked_at IS NULL AND ap.expires_at > now()
        AND ap.context->>'remediationPlanId' = $6
        AND ap.context->>'remediationPlanVersion' = $7) AS approval_valid,
      COALESCE((SELECT jsonb_agg(op.rules) FROM organization_policies op
        WHERE op.organization_id = a.organization_id AND op.is_active = true), '[]'::jsonb) AS policy_sets
      FROM agents a LEFT JOIN agent_tool_permissions p
        ON p.agent_id = a.id AND p.organization_id = a.organization_id AND p.tool_name = $3
      WHERE a.id::text = $1 AND a.organization_id::text = $2
        AND a.status = 'production' AND a.deleted_at IS NULL`,
      [
        input.agentId,
        input.organizationId,
        tool.name,
        input.executionId,
        input.approvalId ?? '',
        input.remediationPlan?.id ?? '',
        input.remediationPlan?.createdAt ?? '',
      ]
    );
    const row = response.rows[0];
    if (row === undefined) return undefined;
    return {
      toolPermissions: row.tool_permissions,
      scopes: row.scopes,
      explicitlyDenied: row.explicitly_denied === true,
      approvalValid: row.approval_valid,
      policies: row.policy_sets.flat(),
    };
  }
}

export class RuntimeToolAuthorization {
  private readonly context = new AsyncLocalStorage<{
    input: IncidentWorkflowInput;
    allowMutations: boolean;
  }>();
  private readonly engine = new PolicyEngine();
  private readonly observability = new Observability();
  constructor(private readonly source?: RuntimePolicySource) {}

  run<T>(input: IncidentWorkflowInput, work: () => Promise<T>, allowMutations = false): Promise<T> {
    return this.context.run({ input, allowMutations }, work);
  }

  currentOrganizationId(): string | undefined {
    return this.context.getStore()?.input.organizationId;
  }

  currentAgentId(): string | undefined {
    return this.context.getStore()?.input.agentId;
  }

  async currentRetrievalResources(tool: Tool): Promise<readonly string[]> {
    const input = this.context.getStore()?.input;
    if (input?.agentId === undefined || this.source === undefined) return [];
    const snapshot = await this.source.load(input, tool);
    if (
      snapshot === undefined ||
      snapshot.explicitlyDenied ||
      !snapshot.toolPermissions.includes('read-runbooks')
    )
      return [];
    if (!snapshot.scopes.includes('resource:*') && !snapshot.scopes.includes('resource:runbooks'))
      return [];
    const decision = this.engine.evaluatePolicyAsCode({
      request: {
        agentId: asAgentId(input.agentId),
        organizationId: asOrganizationId(input.organizationId),
        action: tool.name,
        resource: 'runbooks',
        riskLevel: tool.riskLevel,
        isIrreversible: tool.isIrreversible,
      },
      context: {
        actorOrganizationId: input.organizationId,
        organizationPolicies: [
          ...snapshot.policies,
          {
            id: 'retrieval-grant',
            name: 'Read grant',
            description: 'Current persisted tool grant',
            effect: 'allow',
            priority: 0,
            condition: { action: tool.name },
          },
        ],
      },
    });
    if (
      (!decision.allowed && !decision.requiresApproval) ||
      ((decision.requiresApproval || input.remediationPlan?.requiresHumanApproval === true) &&
        !snapshot.approvalValid)
    )
      return [];
    return input.affectedServices.filter(
      (resource) =>
        snapshot.scopes.includes('resource:*') || snapshot.scopes.includes(`resource:${resource}`)
    );
  }

  wrap(registry: ToolRegistry): ToolRegistry {
    const guarded = new ToolRegistry();
    for (const definition of registry.list()) {
      const registered = registry.get(definition.id);
      if (registered === undefined) continue;
      guarded.register({
        definition,
        execute: async (call: ToolCall): Promise<ToolResult> => {
          const context = this.context.getStore();
          const input = context?.input;
          const readOnly = ['read-logs', 'read-deployments', 'read-runbooks'].includes(
            definition.name
          );
          let allowed = false;
          try {
            if (
              input?.agentId !== undefined &&
              this.source !== undefined &&
              (readOnly || context?.allowMutations === true)
            ) {
              const expectedExecutor = `agent-executor-${input.organizationId}-${input.agentId}`;
              const identityMatches =
                (call.agentId === input.agentId || call.agentId === expectedExecutor) &&
                call.toolId === definition.id &&
                (definition.organizationId === undefined ||
                  definition.organizationId === input.organizationId);
              const snapshot = identityMatches
                ? await this.source.load(input, definition)
                : undefined;
              const values =
                typeof call.input === 'object' && call.input !== null
                  ? (call.input as Record<string, unknown>)
                  : {};
              const resource =
                typeof values['service'] === 'string'
                  ? values['service']
                  : typeof values['resource'] === 'string'
                    ? values['resource']
                    : definition.name === 'read-runbooks'
                      ? 'runbooks'
                      : undefined;
              const conflictingResource =
                typeof values['service'] === 'string' &&
                typeof values['resource'] === 'string' &&
                values['service'] !== values['resource'];
              if (
                snapshot !== undefined &&
                resource !== undefined &&
                !conflictingResource &&
                !snapshot.explicitlyDenied &&
                snapshot.toolPermissions.includes(definition.name) &&
                authorizeResourceAccess({
                  actorOrganizationId: input.organizationId,
                  resourceOrganizationId:
                    typeof values['organizationId'] === 'string'
                      ? values['organizationId']
                      : input.organizationId,
                  action: definition.name,
                  knownActions: registry.list().map((tool) => tool.name),
                  resource,
                  incidentResources:
                    definition.name === 'read-runbooks' ? ['runbooks'] : input.affectedServices,
                  scopes: snapshot.scopes,
                  environment: values['environment'],
                }).allowed
              ) {
                const decision = this.engine.evaluatePolicyAsCode({
                  request: {
                    agentId: asAgentId(input.agentId),
                    organizationId: asOrganizationId(input.organizationId),
                    action: definition.name,
                    resource,
                    riskLevel: definition.riskLevel,
                    isIrreversible: definition.isIrreversible,
                    ...(values['environment'] === 'production' ||
                    values['environment'] === 'staging'
                      ? { environment: values['environment'] }
                      : {}),
                  },
                  context: {
                    actorOrganizationId: input.organizationId,
                    organizationPolicies: [
                      ...snapshot.policies,
                      {
                        id: 'persisted-agent-grant',
                        name: 'Agent tool grant',
                        description: 'Explicit current agent grant',
                        effect: 'allow',
                        priority: 0,
                        condition: { action: definition.name },
                      },
                    ],
                  },
                });
                const approvalRequired =
                  decision.requiresApproval ||
                  definition.riskLevel === 'high' ||
                  input.remediationPlan?.requiresHumanApproval === true;
                allowed =
                  !definition.isIrreversible &&
                  definition.requiresDoubleApproval !== true &&
                  (decision.allowed || decision.requiresApproval) &&
                  (!approvalRequired || snapshot.approvalValid);
              }
            }
          } catch {
            // Failure of the authority store or policy evaluator must never authorize a tool.
            allowed = false;
          }
          if (!allowed)
            return {
              ok: false,
              callId: call.id,
              toolId: call.toolId,
              error: 'Runtime authorization denied',
              code: 'AUTHORIZATION_DENIED',
              retryable: false,
              durationMs: 0,
            };
          const { result } = await this.observability.withExecutionSpan(
            'tool.call',
            {
              organizationId: input?.organizationId,
              executionId: input?.executionId,
              agentId: call.agentId,
              toolId: definition.id,
              actorType: 'agent',
            },
            async (span) => {
              const result = await registered.execute(call);
              span.setAttributes({ 'tool.name': definition.name, 'tool.success': result.ok });
              return result;
            }
          );
          return result;
        },
      });
    }
    return guarded;
  }
}
