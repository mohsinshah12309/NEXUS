import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import {
  AcceptOrganizationInviteRequest,
  AgentCredentialCreatedResponse,
  AgentCredentialResponse,
  AgentDetailsResponse,
  AgentReadinessScorecardSchema,
  AgentResponse,
  AgentToolCheckRequest,
  AgentToolPermissionResponse,
  ApprovalDecisionSchema,
  ApprovalRequestSchema,
  ApproveExecutionRequest,
  AssignUserRolesRequest,
  AuditLogResponse,
  AuthTokenResponse,
  AuthUserResponse,
  CreateAgentCredentialRequest,
  CreateAgentRequest,
  CreateExecutionRequest,
  CreateIncidentRequest,
  CreateIncidentResponse,
  CreateOrganizationRequest,
  CreateToolRequest,
  CreateWorkflowRequest,
  DiffWorkflowVersionsQuery,
  EvaluateAgentRequest,
  EvaluationCaseSchema,
  EvaluationResultSchema,
  EvaluationRunSchema,
  ExecutionResponse,
  HealthResponse,
  IncidentWebhookPayload,
  InviteMemberRequest,
  ListAgentsQuery,
  ListToolsQuery,
  ListWorkflowsQuery,
  LoginRequest,
  LogoutRequest,
  LogoutResponse,
  OrgUserResponse,
  OrganizationInviteCreatedResponse,
  OrganizationMemberResponse,
  OrganizationResponse,
  OrganizationSettingsSchema,
  PaginatedAgentsResponse,
  PermissionSchema,
  PromoteAgentRequest,
  PromoteWorkflowVersionRequest,
  RefreshTokenRequest,
  RegisterRequest,
  RollbackWorkflowRequest,
  StartIncidentWorkflowRequest,
  StartIncidentWorkflowResponse,
  TestToolRequest,
  ToolResponse,
  ToolTestResponse,
  UpdateAgentRequest,
  UpdateAgentToolPermissionsRequest,
  UpdateOrganizationSettingsRequest,
  UserPermissionsResponse,
  UserRolesResponse,
  WorkflowResponse,
  WorkflowVersionDiffResponse,
  WorkflowVersionResponse,
  createToolValidator,
  safeParseContract,
  validateRequest,
  validateToolInput,
  validateToolOutput,
} from './index';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const AGENT_ID = '33333333-3333-4333-8333-333333333333';
const WORKFLOW_ID = '44444444-4444-4444-8444-444444444444';
const EXEC_ID = '55555555-5555-4555-8555-555555555555';
const APPROVAL_ID = '66666666-6666-4666-8666-666666666666';
const NOW_ISO = '2026-12-01T12:00:00.000Z';

describe('@nexus/contracts Zod validation', () => {
  describe('Agent schemas', () => {
    it('should validate CreateAgentRequest, UpdateAgentRequest, and AgentResponse', () => {
      const created = CreateAgentRequest.parse({
        name: 'Triage Agent',
        description: 'Assesses incident severity',
        modelConfig: {
          provider: 'ollama',
          model: 'llama3.1:8b',
          temperature: 0.2,
          maxTokens: 2048,
        },
        budgetLimit: 25,
      });
      expect(created.toolPermissions).toEqual([]);

      expect(UpdateAgentRequest.safeParse({ budgetLimit: 50 }).success).toBe(true);
      expect(UpdateAgentRequest.safeParse({ budgetLimit: -1 }).success).toBe(false);

      const response = AgentResponse.safeParse({
        id: AGENT_ID,
        organizationId: ORG_ID,
        name: 'Triage Agent',
        description: 'Assesses incident severity',
        status: 'draft',
        version: 1,
        modelConfig: created.modelConfig,
        toolPermissions: ['read-logs'],
        budgetLimit: 25,
        createdBy: USER_ID,
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      });
      expect(response.success).toBe(true);
    });
  });

  describe('Workflow, Execution, and Approval schemas', () => {
    it('should validate CreateWorkflowRequest and WorkflowResponse and reject empty steps', () => {
      const validWorkflow = {
        name: 'Incident Flow',
        description: 'Triage and investigate production 500s',
        steps: [
          {
            stepId: 'triage',
            agentId: AGENT_ID,
            timeout: '30s',
          },
        ],
        triggers: [{ type: 'webhook', config: { source: 'pagerduty' } }],
      };

      const parsed = CreateWorkflowRequest.parse(validWorkflow);
      expect(parsed.steps[0]?.retryPolicy.maximumAttempts).toBe(5);

      expect(CreateWorkflowRequest.safeParse({ ...validWorkflow, steps: [] }).success).toBe(false);

      expect(
        WorkflowResponse.safeParse({
          id: WORKFLOW_ID,
          organizationId: ORG_ID,
          name: parsed.name,
          description: parsed.description,
          steps: parsed.steps,
          triggers: parsed.triggers,
          version: 1,
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        }).success
      ).toBe(true);
    });

    it('should validate Execution and Approval schemas', () => {
      expect(CreateExecutionRequest.parse({ workflowVersionId: WORKFLOW_ID }).input).toEqual({});
      expect(CreateExecutionRequest.safeParse({ workflowVersionId: 'not-a-uuid' }).success).toBe(
        false
      );

      expect(
        ExecutionResponse.safeParse({
          id: EXEC_ID,
          workflowVersionId: WORKFLOW_ID,
          organizationId: ORG_ID,
          status: 'running',
          startedAt: NOW_ISO,
          totalCost: 0.02,
          totalTokens: 450,
        }).success
      ).toBe(true);

      expect(
        ApprovalRequestSchema.safeParse({
          id: APPROVAL_ID,
          executionId: EXEC_ID,
          action: 'rollback-deployment',
          reason: 'Error rate spiked after v2.4.1',
          riskLevel: 'high',
          status: 'pending',
          proposedBy: AGENT_ID,
        }).success
      ).toBe(true);

      expect(
        ApprovalDecisionSchema.safeParse({ decision: 'approve', comment: 'LGTM' }).success
      ).toBe(true);
      expect(ApprovalDecisionSchema.safeParse({ decision: 'maybe' }).success).toBe(false);
    });
  });

  describe('Evaluation and Health schemas', () => {
    it('should validate EvaluationCaseSchema, EvaluationResultSchema, EvaluationRunSchema, and HealthResponse', () => {
      const evalCase = EvaluationCaseSchema.parse({
        id: 'eval-db-01',
        workflowId: WORKFLOW_ID,
        input: { error: 'ECONNREFUSED 5432' },
        expectedOutput: { rootCause: 'database_connection_failure' },
        expectedTools: ['read-logs', 'read-deployments'],
        riskLevel: 'low',
        tags: ['database'],
      });
      expect(evalCase.tags).toEqual(['database']);

      const evalResult = EvaluationResultSchema.safeParse({
        caseId: evalCase.id,
        passed: true,
        actualOutput: { rootCause: 'database_connection_failure' },
        expectedOutput: evalCase.expectedOutput,
        toolAccuracy: 1,
        policyCompliance: true,
        durationMs: 1200,
        costUsd: 0.004,
      });
      expect(evalResult.success).toBe(true);

      expect(
        EvaluationResultSchema.safeParse({
          caseId: evalCase.id,
          passed: true,
          actualOutput: {},
          expectedOutput: {},
          toolAccuracy: 1.5,
          policyCompliance: true,
          durationMs: 10,
          costUsd: 0,
        }).success
      ).toBe(false);

      expect(
        EvaluationRunSchema.safeParse({
          id: EXEC_ID,
          organizationId: ORG_ID,
          agentVersionId: AGENT_ID,
          status: 'completed',
          caseIds: [evalCase.id],
          results: evalResult.success ? [evalResult.data] : [],
          passRate: 1,
          startedAt: NOW_ISO,
          completedAt: NOW_ISO,
        }).success
      ).toBe(true);

      expect(
        HealthResponse.safeParse({
          status: 'ok',
          service: 'nexus-api',
          timestamp: NOW_ISO,
          checks: { database: true },
        }).success
      ).toBe(true);
    });
  });

  describe('validateRequest middleware helper', () => {
    it('should call next() and populate defaults when request body is valid', () => {
      const middleware = validateRequest(CreateExecutionRequest);
      const req: { body: unknown } = { body: { workflowVersionId: WORKFLOW_ID } };
      const status = vi.fn().mockReturnThis();
      const json = vi.fn();
      const next = vi.fn();

      middleware(req, { status, json }, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(status).not.toHaveBeenCalled();
      expect(req.body).toEqual({ workflowVersionId: WORKFLOW_ID, input: {} });
    });

    it('should return 400 with Zod error details and skip next() when invalid', () => {
      const middleware = validateRequest(CreateAgentRequest);
      const req = {
        body: {
          name: '',
          description: 'Invalid agent',
          modelConfig: { provider: 'invalid', model: '', temperature: 9, maxTokens: -1 },
          budgetLimit: 0,
        },
      };
      const json = vi.fn();
      const status = vi.fn().mockReturnValue({ json });
      const next = vi.fn();

      middleware(req, { status, json }, next);

      expect(next).not.toHaveBeenCalled();
      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'error',
          message: 'Validation failed',
          code: 'VALIDATION_ERROR',
          details: expect.arrayContaining([
            expect.objectContaining({ path: 'name' }),
            expect.objectContaining({ path: 'modelConfig.provider' }),
          ]),
        })
      );
    });
  });

  describe('tool input/output .safeParse() wrappers', () => {
    const inputSchema = z.object({ service: z.string().min(1), limit: z.number().int().max(100) });
    const outputSchema = z.object({ lines: z.array(z.string()) });

    it('should validate tool inputs and outputs safely without throwing', () => {
      const okInput = validateToolInput('read-logs', inputSchema, { service: 'api', limit: 20 });
      expect(okInput).toEqual({ ok: true, data: { service: 'api', limit: 20 } });

      const badInput = validateToolInput('read-logs', inputSchema, { service: '', limit: 500 });
      expect(badInput.ok).toBe(false);
      if (!badInput.ok) {
        expect(badInput.error.code).toBe('TOOL_INPUT_VALIDATION_ERROR');
      }

      const okOutput = validateToolOutput('read-logs', outputSchema, { lines: ['ERR 500'] });
      expect(okOutput).toEqual({ ok: true, data: { lines: ['ERR 500'] } });

      const badOutput = validateToolOutput('read-logs', outputSchema, { lines: 'invalid' });
      expect(badOutput.ok).toBe(false);
      if (!badOutput.ok) {
        expect(badOutput.error.code).toBe('TOOL_OUTPUT_VALIDATION_ERROR');
      }
    });

    it('should provide createToolValidator and safeParseContract helpers', () => {
      const validator = createToolValidator('read-logs', inputSchema, outputSchema);
      expect(validator.parseInput({ service: 'web', limit: 10 }).ok).toBe(true);
      expect(validator.parseOutput({ lines: [] }).ok).toBe(true);
      expect(safeParseContract(ApprovalDecisionSchema, { decision: 'reject' }).ok).toBe(true);
    });
  });

  describe('Auth schemas', () => {
    it('should normalize emails and validate RegisterRequest, LoginRequest, RefreshTokenRequest, and LogoutRequest', () => {
      const register = RegisterRequest.parse({
        email: '  Admin@Nexus.DEV ',
        password: 'StrongPassword!123',
        organizationName: 'Acme Ops',
      });
      expect(register.email).toBe('admin@nexus.dev');

      expect(
        RegisterRequest.safeParse({
          email: 'user@nexus.dev',
          password: 'short',
        }).success
      ).toBe(false);

      expect(
        RegisterRequest.safeParse({
          email: 'user@nexus.dev',
          password: 'StrongPassword!123',
          organizationName: 'Acme',
          organizationId: ORG_ID,
        }).success
      ).toBe(false);

      expect(
        LoginRequest.parse({
          email: ' DEV@nexus.dev ',
          password: 'StrongPassword!123',
        }).email
      ).toBe('dev@nexus.dev');

      expect(RefreshTokenRequest.safeParse({ refreshToken: 'tok-1' }).success).toBe(true);
      expect(RefreshTokenRequest.safeParse({ refreshToken: '' }).success).toBe(false);
      expect(LogoutRequest.safeParse({}).success).toBe(true);
    });

    it('should validate AuthUserResponse, AuthTokenResponse, and LogoutResponse', () => {
      const user = AuthUserResponse.parse({
        id: USER_ID,
        organizationId: ORG_ID,
        email: 'admin@nexus.dev',
        role: 'admin',
        createdAt: NOW_ISO,
      });

      expect(
        AuthTokenResponse.safeParse({
          accessToken: 'access-jwt',
          refreshToken: 'refresh-jwt',
          tokenType: 'Bearer',
          expiresIn: 900,
          refreshExpiresIn: 604800,
          user,
        }).success
      ).toBe(true);

      expect(LogoutResponse.safeParse({ status: 'ok', revokedCount: 1 }).success).toBe(true);
    });
  });

  describe('Organization & Multi-Tenancy schemas', () => {
    it('should validate CreateOrganizationRequest, UpdateOrganizationSettingsRequest, and InviteMemberRequest', () => {
      const orgReq = CreateOrganizationRequest.parse({
        name: 'Reliability Ops',
        slug: 'reliability-ops',
        plan: 'starter',
        settings: {
          monthlyBudgetUsd: 500,
          retentionDays: 90,
          allowedRegions: ['us-east-1', 'eu-west-1'],
        },
      });
      expect(orgReq.plan).toBe('starter');

      expect(
        CreateOrganizationRequest.safeParse({
          name: 'Bad Slug',
          slug: 'Invalid Slug!',
        }).success
      ).toBe(false);

      expect(
        UpdateOrganizationSettingsRequest.safeParse({
          monthlyBudgetUsd: -10,
        }).success
      ).toBe(false);

      expect(
        OrganizationSettingsSchema.safeParse({
          retentionDays: 180,
          allowedRegions: ['us-west-2'],
        }).success
      ).toBe(true);

      const invite = InviteMemberRequest.parse({
        email: '  Dev@Nexus.DEV ',
        role: 'developer',
      });
      expect(invite.email).toBe('dev@nexus.dev');

      expect(AcceptOrganizationInviteRequest.safeParse({ token: '' }).success).toBe(false);
    });

    it('should validate OrganizationResponse, OrganizationMemberResponse, and OrganizationInviteCreatedResponse', () => {
      expect(
        OrganizationResponse.safeParse({
          id: ORG_ID,
          name: 'Reliability Ops',
          slug: 'reliability-ops',
          plan: 'free',
          settings: { monthlyBudgetUsd: 250, retentionDays: 90, allowedRegions: ['us-east-1'] },
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        }).success
      ).toBe(true);

      expect(
        OrganizationMemberResponse.safeParse({
          id: USER_ID,
          organizationId: ORG_ID,
          userId: USER_ID,
          email: 'owner@nexus.dev',
          role: 'admin',
          isOwner: true,
          createdAt: NOW_ISO,
        }).success
      ).toBe(true);

      expect(
        OrganizationInviteCreatedResponse.safeParse({
          id: AGENT_ID,
          organizationId: ORG_ID,
          email: 'member@nexus.dev',
          role: 'viewer',
          invitedBy: USER_ID,
          status: 'pending',
          expiresAt: NOW_ISO,
          createdAt: NOW_ISO,
          inviteToken: 'opaque-invite-token',
        }).success
      ).toBe(true);
    });
  });

  describe('User Management, RBAC & Audit schemas', () => {
    it('should validate AssignUserRolesRequest, PermissionSchema, and ApproveExecutionRequest', () => {
      expect(AssignUserRolesRequest.parse({ roles: ['viewer', 'approver'] }).roles).toEqual([
        'viewer',
        'approver',
      ]);
      expect(AssignUserRolesRequest.safeParse({ roles: [] }).success).toBe(false);
      expect(AssignUserRolesRequest.safeParse({ roles: ['superadmin'] }).success).toBe(false);

      expect(PermissionSchema.safeParse('executions:approve').success).toBe(true);
      expect(PermissionSchema.safeParse('unknown:perm').success).toBe(false);

      expect(ApproveExecutionRequest.parse({}).decision).toBe('approve');
    });

    it('should validate OrgUserResponse, UserRolesResponse, UserPermissionsResponse, and AuditLogResponse', () => {
      expect(
        OrgUserResponse.safeParse({
          id: USER_ID,
          organizationId: ORG_ID,
          email: 'dev@nexus.dev',
          role: 'developer',
          roles: ['developer', 'approver'],
          permissions: ['agents:read', 'agents:write', 'executions:approve'],
          isOwner: false,
          createdAt: NOW_ISO,
        }).success
      ).toBe(true);

      expect(
        UserRolesResponse.safeParse({
          userId: USER_ID,
          organizationId: ORG_ID,
          roles: ['approver'],
        }).success
      ).toBe(true);

      expect(
        UserPermissionsResponse.safeParse({
          userId: USER_ID,
          organizationId: ORG_ID,
          roles: ['approver'],
          permissions: ['executions:read', 'executions:approve'],
        }).success
      ).toBe(true);

      expect(
        AuditLogResponse.safeParse({
          id: APPROVAL_ID,
          organizationId: ORG_ID,
          actorUserId: USER_ID,
          actorEmail: 'viewer@nexus.dev',
          action: 'POST',
          resource: '/api/v1/agents',
          requiredPermission: 'agents:write',
          outcome: 'denied',
          reason: 'Missing required permission(s): agents:write',
          requestId: 'req-123',
          ipAddress: '127.0.0.1',
          createdAt: NOW_ISO,
        }).success
      ).toBe(true);
    });
  });

  describe('Agent Identity, Tool Permissions & Credentials schemas', () => {
    it('should validate credential defaults (3600s), tool permission updates, and responses', () => {
      const credReq = CreateAgentCredentialRequest.parse({
        scopes: ['executions:write'],
      });
      expect(credReq.ttlSeconds).toBe(3600);

      expect(
        CreateAgentCredentialRequest.safeParse({
          scopes: [],
        }).success
      ).toBe(false);

      expect(
        UpdateAgentToolPermissionsRequest.safeParse({
          toolPermissions: ['read-logs', 'read-runbooks'],
        }).success
      ).toBe(true);

      expect(
        AgentToolCheckRequest.safeParse({
          toolName: 'read-logs',
          targetAgentId: AGENT_ID,
        }).success
      ).toBe(true);

      const cred = AgentCredentialResponse.parse({
        id: APPROVAL_ID,
        agentId: AGENT_ID,
        organizationId: ORG_ID,
        scopes: ['executions:write'],
        expiresAt: NOW_ISO,
        createdBy: USER_ID,
        createdAt: NOW_ISO,
      });

      expect(
        AgentCredentialCreatedResponse.safeParse({
          ...cred,
          token: 'signed-agent-jwt',
          tokenType: 'Bearer',
          expiresIn: 3600,
        }).success
      ).toBe(true);

      expect(
        AgentToolPermissionResponse.safeParse({
          id: APPROVAL_ID,
          agentId: AGENT_ID,
          organizationId: ORG_ID,
          toolName: 'read-logs',
          allowed: true,
          grantedBy: USER_ID,
          grantedAt: NOW_ISO,
        }).success
      ).toBe(true);
    });
  });

  describe('Phase 14 Agent CRUD, Pagination, Evaluation & Promotion schemas', () => {
    it('should validate ListAgentsQuery defaults, PromoteAgentRequest, EvaluateAgentRequest, scorecard, and paginated/details responses', () => {
      const query = ListAgentsQuery.parse({});
      expect(query.page).toBe(1);
      expect(query.limit).toBe(20);

      expect(PromoteAgentRequest.parse({ targetStatus: 'staging' }).targetStatus).toBe('staging');
      expect(PromoteAgentRequest.safeParse({ targetStatus: 'archived' }).success).toBe(false);

      expect(
        EvaluateAgentRequest.safeParse({ passRate: 0.9, promptInjectionPassed: true }).success
      ).toBe(true);
      expect(EvaluateAgentRequest.safeParse({}).success).toBe(false);

      const scorecard = AgentReadinessScorecardSchema.parse({
        status: 'ready_for_staging',
        evaluationPassed: true,
        promptInjectionPassed: true,
        passRate: 0.9,
        readinessScore: 100,
        checks: {
          hasModelConfig: true,
          hasPositiveBudget: true,
          hasEvaluationPass: true,
          hasPromptInjectionPass: true,
        },
        blockers: [],
      });

      const agentItem = AgentResponse.parse({
        id: AGENT_ID,
        organizationId: ORG_ID,
        name: 'Triage Agent',
        description: 'Triages alerts',
        prompt: 'Stay concise.',
        status: 'draft',
        version: 1,
        modelConfig: {
          provider: 'ollama',
          model: 'llama3.1:8b',
          temperature: 0.1,
          maxTokens: 1024,
        },
        toolPermissions: ['read-logs'],
        budgetLimit: 10,
        createdBy: USER_ID,
        readinessScorecard: scorecard,
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      });

      expect(
        PaginatedAgentsResponse.safeParse({
          organizationId: ORG_ID,
          items: [agentItem],
          pagination: {
            page: 1,
            limit: 20,
            total: 1,
            totalPages: 1,
            hasNext: false,
          },
        }).success
      ).toBe(true);

      expect(
        AgentDetailsResponse.safeParse({
          ...agentItem,
          toolPermissionDetails: [
            {
              id: APPROVAL_ID,
              agentId: AGENT_ID,
              organizationId: ORG_ID,
              toolName: 'read-logs',
              allowed: true,
              grantedBy: USER_ID,
              grantedAt: NOW_ISO,
            },
          ],
        }).success
      ).toBe(true);
    });
  });

  describe('Phase 15 Tool Registry schemas', () => {
    it('validates CreateToolRequest (provider endpoint rule), ListToolsQuery, TestToolRequest, ToolResponse, and ToolTestResponse', () => {
      // HTTP tool missing endpoint must fail
      expect(
        CreateToolRequest.safeParse({
          name: 'webhook-alert',
          description: 'Send alert webhook',
          category: 'notification',
          provider: 'http',
          riskLevel: 'medium',
          isIrreversible: false,
          inputSchema: { type: 'object', properties: { msg: { type: 'string' } } },
          outputSchema: { type: 'object', properties: { sent: { type: 'boolean' } } },
        }).success
      ).toBe(false);

      const created = CreateToolRequest.parse({
        name: 'purge-old-snapshots',
        description: 'Delete stale snapshots irreversibly',
        category: 'database',
        provider: 'http',
        riskLevel: 'high',
        isIrreversible: true,
        endpoint: 'https://ops.example.com/purge',
        inputSchema: {
          type: 'object',
          required: ['clusterId'],
          properties: { clusterId: { type: 'string' } },
        },
        outputSchema: {
          type: 'object',
          required: ['deleted'],
          properties: { deleted: { type: 'integer' } },
        },
        examples: [
          {
            description: 'Purge cluster snapshots',
            input: { clusterId: 'c-1' },
            output: { deleted: 4 },
          },
        ],
      });
      expect(created.isIrreversible).toBe(true);

      expect(ListToolsQuery.safeParse({ riskLevel: 'high', category: 'compute' }).success).toBe(
        true
      );
      expect(TestToolRequest.safeParse({ input: { clusterId: 'c-1' } }).success).toBe(true);

      expect(
        ToolResponse.safeParse({
          id: AGENT_ID,
          organizationId: null,
          builtIn: true,
          name: 'read-logs',
          description: 'Reads logs',
          category: 'database',
          provider: 'internal',
          riskLevel: 'low',
          isIrreversible: false,
          requiresDoubleApproval: false,
          requiredApprovals: 0,
          inputSchema: { type: 'object' },
          outputSchema: { type: 'object' },
          examples: [],
        }).success
      ).toBe(true);

      expect(
        ToolTestResponse.safeParse({
          toolId: AGENT_ID,
          toolName: 'purge-old-snapshots',
          dryRun: true,
          inputValid: true,
          outputValid: true,
          validationErrors: [],
          output: { deleted: 1 },
          riskLevel: 'high',
          isIrreversible: true,
          requiresDoubleApproval: true,
          requiredApprovals: 2,
          policyDecision: {
            allowed: false,
            requiresApproval: true,
            reason: 'Requires double approval',
          },
          durationMs: 2,
        }).success
      ).toBe(true);
    });
  });

  describe('Phase 16 Workflow Definition & React Flow Visualization schemas', () => {
    it('validates ListWorkflowsQuery and WorkflowResponse with React Flow nodes & edges', () => {
      expect(ListWorkflowsQuery.safeParse({ status: 'draft', search: 'incident' }).success).toBe(
        true
      );
      expect(ListWorkflowsQuery.safeParse({ status: 'unknown' }).success).toBe(false);

      const res = WorkflowResponse.safeParse({
        id: WORKFLOW_ID,
        organizationId: ORG_ID,
        name: 'Incident Flow',
        description: 'Triage and remediate',
        status: 'draft',
        steps: [
          {
            stepId: 'triage',
            agentId: AGENT_ID,
            timeout: '30s',
          },
        ],
        triggers: [{ type: 'manual', config: {} }],
        version: 1,
        activeVersionId: APPROVAL_ID,
        visualization: {
          nodes: [
            {
              id: 'triage',
              type: 'workflowStep',
              position: { x: 0, y: 0 },
              data: {
                stepId: 'triage',
                agentId: AGENT_ID,
                timeout: '30s',
                retryPolicy: { maximumAttempts: 5, initialInterval: '1s', backoffCoefficient: 2 },
                level: 0,
                dependsOn: [],
              },
            },
          ],
          edges: [],
          topologicalOrder: ['triage'],
        },
        createdBy: USER_ID,
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      });
      expect(res.success).toBe(true);
    });
  });

  describe('Phase 17 Workflow Versioning, Rollback & Diff schemas', () => {
    it('validates WorkflowVersionResponse, RollbackWorkflowRequest, DiffWorkflowVersionsQuery, and WorkflowVersionDiffResponse', () => {
      expect(PromoteWorkflowVersionRequest.safeParse({ comment: 'Ready for prod' }).success).toBe(
        true
      );
      expect(RollbackWorkflowRequest.safeParse({ targetVersionNumber: 1 }).success).toBe(true);
      expect(RollbackWorkflowRequest.safeParse({}).success).toBe(false);
      expect(DiffWorkflowVersionsQuery.safeParse({ from: '1', to: '2' }).success).toBe(true);

      expect(
        WorkflowVersionResponse.safeParse({
          id: APPROVAL_ID,
          workflowId: WORKFLOW_ID,
          organizationId: ORG_ID,
          versionNumber: 1,
          isActive: true,
          name: 'Incident Flow',
          description: 'Initial snapshot',
          steps: [{ stepId: 'triage', agentId: AGENT_ID, timeout: '30s' }],
          triggers: [{ type: 'manual', config: {} }],
          createdBy: USER_ID,
          createdAt: NOW_ISO,
        }).success
      ).toBe(true);

      expect(
        WorkflowVersionDiffResponse.safeParse({
          workflowId: WORKFLOW_ID,
          fromVersionId: APPROVAL_ID,
          toVersionId: EXEC_ID,
          fromVersionNumber: 1,
          toVersionNumber: 2,
          changed: true,
          metadata: {
            nameChanged: false,
            fromName: 'Incident Flow',
            toName: 'Incident Flow',
            descriptionChanged: true,
            fromDescription: 'Initial',
            toDescription: 'Updated',
          },
          triggers: { added: [], removed: [] },
          steps: {
            added: [],
            removed: [],
            modified: [],
          },
        }).success
      ).toBe(true);
    });
  });

  describe('Phase 18 Temporal Incident Workflow trigger schemas', () => {
    it('validates StartIncidentWorkflowRequest and StartIncidentWorkflowResponse', () => {
      const req = StartIncidentWorkflowRequest.parse({
        incidentId: 'inc-001',
        title: 'API gateway 503 spike',
      });
      expect(req.severity).toBe('medium');
      expect(req.affectedServices).toEqual([]);

      expect(
        StartIncidentWorkflowResponse.safeParse({
          executionId: EXEC_ID,
          incidentId: 'inc-001',
          organizationId: ORG_ID,
          workflowId: 'incident-11111111-' + EXEC_ID,
          runId: 'temporal-run-id',
          namespace: 'nexus-default',
          taskQueue: 'nexus-incident-queue',
          status: 'started',
        }).success
      ).toBe(true);
    });
  });

  describe('Phase 20 Incident Intake schemas', () => {
    it('validates CreateIncidentRequest, IncidentWebhookPayload, and IncidentResponse', () => {
      const created = CreateIncidentRequest.parse({
        title: 'Payments latency spike',
        description: 'p99 latency exceeded 2500ms in us-east-1',
        severity: 'high',
        affectedServices: ['payments-api'],
        autoApprove: true,
      });
      expect(created.source).toBe('manual');
      expect(created.autoApprove).toBe(true);

      expect(
        CreateIncidentRequest.safeParse({
          title: 'Bad',
          description: 'Bad severity',
          severity: 'sev0',
        }).success
      ).toBe(false);

      expect(
        IncidentWebhookPayload.safeParse({
          organizationId: ORG_ID,
          title: 'Alert: DB connection saturation',
          description: '95% connections used',
          severity: 'critical',
          affectedServices: ['postgres-primary'],
          eventId: 'evt-9001',
        }).success
      ).toBe(true);

      expect(
        CreateIncidentResponse.safeParse({
          id: EXEC_ID,
          organizationId: ORG_ID,
          title: 'Payments latency spike',
          description: 'p99 latency exceeded 2500ms',
          severity: 'high',
          status: 'triaging',
          source: 'manual',
          fingerprint: 'fp-1234',
          affectedServices: ['payments-api'],
          autoApprove: true,
          executionId: EXEC_ID,
          workflowVersionId: null,
          temporalWorkflowId: 'incident-11111111-1111',
          temporalRunId: 'run-1',
          workflowTriggerStatus: 'triggered',
          execution: {
            executionId: EXEC_ID,
            workflowVersionId: null,
            temporalWorkflowId: 'incident-11111111-1111',
            temporalRunId: 'run-1',
            triggerStatus: 'triggered',
          },
          metadata: {},
          createdBy: USER_ID,
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
          deduplicated: false,
        }).success
      ).toBe(true);
    });
  });
});
