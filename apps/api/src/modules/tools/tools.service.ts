/**
 * @nexus/api - Tool Registry Service
 * Phase 15: Built-in + tenant-scoped tool registry, schema validation, dry-run execution, and TTL cache
 */

import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';

import {
  type CreateToolRequestDTO,
  type ListToolsQueryDTO,
  type TestToolRequestDTO,
  type ToolResponseDTO,
  type ToolTestResponseDTO,
} from '@nexus/contracts';
import { Observability } from '@nexus/observability';
import { PolicyEngine } from '@nexus/policy-engine';
import {
  type AuthenticatedUser,
  type Tool,
  asOrganizationId,
  asToolId,
  getRequiredApprovalsForTool,
} from '@nexus/shared';
import {
  BUILTIN_TOOLS,
  createDefaultToolRegistry,
  validateToolEndpointUrl,
} from '@nexus/tool-registry';

import { type ToolRecord, ToolsStore } from './tools.store';

const TOOL_CACHE_TTL_MS = 10 * 60 * 1000;

interface CachedToolListEntry {
  readonly items: readonly ToolResponseDTO[];
  readonly expiresAt: number;
}

function toToolResponseFromDomain(tool: Tool): ToolResponseDTO {
  const requiredApprovals = getRequiredApprovalsForTool(tool);
  return {
    id: tool.id,
    organizationId: tool.organizationId ?? null,
    builtIn: true,
    name: tool.name,
    description: tool.description,
    category: tool.category,
    provider: tool.provider,
    riskLevel: tool.riskLevel,
    isIrreversible: tool.isIrreversible,
    requiresDoubleApproval: tool.isIrreversible,
    requiredApprovals,
    inputSchema: tool.inputSchema,
    outputSchema: tool.outputSchema,
    examples: [...(tool.examples ?? [])].map((ex) => ({
      description: ex.description,
      input: { ...ex.input },
      output: { ...ex.output },
    })),
    ...(tool.endpoint !== undefined ? { endpoint: tool.endpoint } : {}),
  };
}

function toToolResponseFromRecord(record: ToolRecord): ToolResponseDTO {
  const requiredApprovals = getRequiredApprovalsForTool(record);
  return {
    id: record.id,
    organizationId: record.organizationId,
    builtIn: false,
    name: record.name,
    description: record.description,
    category: record.category,
    provider: record.provider,
    riskLevel: record.riskLevel,
    isIrreversible: record.isIrreversible,
    requiresDoubleApproval: record.isIrreversible,
    requiredApprovals,
    inputSchema: record.inputSchema,
    outputSchema: record.outputSchema,
    examples: record.examples.map((ex) => ({
      description: ex.description,
      input: { ...ex.input },
      output: { ...ex.output },
    })),
    ...(record.endpoint !== null ? { endpoint: record.endpoint } : {}),
    createdBy: record.createdBy,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

function toDomainToolFromResponse(dto: ToolResponseDTO): Tool {
  return {
    id: asToolId(dto.id),
    ...(typeof dto.organizationId === 'string'
      ? { organizationId: asOrganizationId(dto.organizationId) }
      : {}),
    name: dto.name,
    description: dto.description,
    category: dto.category,
    provider: dto.provider,
    riskLevel: dto.riskLevel,
    isIrreversible: dto.isIrreversible,
    requiresDoubleApproval: dto.requiresDoubleApproval,
    inputSchema: dto.inputSchema,
    outputSchema: dto.outputSchema,
    examples: dto.examples,
    ...(dto.endpoint !== undefined ? { endpoint: dto.endpoint } : {}),
  };
}

@Injectable()
export class ToolsService {
  private readonly registry = createDefaultToolRegistry();
  private readonly policyEngine = new PolicyEngine();
  private readonly observability = new Observability();
  private readonly orgToolCache = new Map<string, CachedToolListEntry>();

  constructor(private readonly toolsStore: ToolsStore) {}

  private cacheKey(organizationId: string): string {
    return `nexus:${organizationId}:tools:all`;
  }

  private invalidateOrgCache(organizationId: string): void {
    this.orgToolCache.delete(this.cacheKey(organizationId));
  }

  private async getCombinedOrgTools(organizationId: string): Promise<readonly ToolResponseDTO[]> {
    const key = this.cacheKey(organizationId);
    const cached = this.orgToolCache.get(key);
    if (cached !== undefined && cached.expiresAt > Date.now()) {
      return cached.items;
    }

    const customRecords = await this.toolsStore.listToolsScoped(organizationId);
    const items: ToolResponseDTO[] = [
      ...BUILTIN_TOOLS.map(toToolResponseFromDomain),
      ...customRecords.map(toToolResponseFromRecord),
    ];

    this.orgToolCache.set(key, {
      items,
      expiresAt: Date.now() + TOOL_CACHE_TTL_MS,
    });
    return items;
  }

  async registerTool(
    actor: AuthenticatedUser,
    input: CreateToolRequestDTO
  ): Promise<ToolResponseDTO> {
    const normalizedName = input.name.trim().toLowerCase();
    const collidesBuiltin = BUILTIN_TOOLS.some((t) => t.name === normalizedName);
    if (collidesBuiltin) {
      throw new ConflictException(
        `Tool name "${normalizedName}" is reserved by a built-in NEXUS tool`
      );
    }

    if (input.endpoint !== undefined) {
      const endpointCheck = validateToolEndpointUrl(input.endpoint);
      if (!endpointCheck.valid) {
        throw new BadRequestException(endpointCheck.reason ?? 'Invalid tool endpoint URL');
      }
    }

    const created = await this.toolsStore.createToolScoped({
      organizationId: actor.organizationId,
      name: normalizedName,
      description: input.description,
      category: input.category,
      provider: input.provider,
      riskLevel: input.riskLevel,
      isIrreversible: input.isIrreversible,
      inputSchema: input.inputSchema,
      outputSchema: input.outputSchema,
      examples: input.examples,
      endpoint: input.endpoint,
      createdBy: actor.userId,
    });

    this.invalidateOrgCache(actor.organizationId);
    this.observability.createSpan('tool.register', {
      organizationId: asOrganizationId(actor.organizationId),
      toolId: created.id,
      actorType: 'user',
    });

    return toToolResponseFromRecord(created);
  }

  async listTools(
    organizationId: string,
    query: ListToolsQueryDTO = {}
  ): Promise<readonly ToolResponseDTO[]> {
    const allTools = await this.getCombinedOrgTools(organizationId);
    const search = query.search?.trim().toLowerCase() ?? '';

    return allTools.filter((tool) => {
      if (query.category !== undefined && tool.category !== query.category) {
        return false;
      }
      if (query.riskLevel !== undefined && tool.riskLevel !== query.riskLevel) {
        return false;
      }
      if (query.provider !== undefined && tool.provider !== query.provider) {
        return false;
      }
      if (
        search.length > 0 &&
        !tool.name.toLowerCase().includes(search) &&
        !tool.description.toLowerCase().includes(search)
      ) {
        return false;
      }
      return true;
    });
  }

  async getTool(organizationId: string, idOrName: string): Promise<ToolResponseDTO> {
    const trimmed = idOrName.trim();
    const builtin = BUILTIN_TOOLS.find((t) => t.id === trimmed || t.name === trimmed);
    if (builtin !== undefined) {
      return toToolResponseFromDomain(builtin);
    }

    const custom = await this.toolsStore.findToolByIdOrNameScoped(organizationId, trimmed);
    if (custom === undefined) {
      throw new NotFoundException(`Tool "${trimmed}" not found in registry`);
    }

    return toToolResponseFromRecord(custom);
  }

  async testTool(
    actor: AuthenticatedUser,
    idOrName: string,
    body: TestToolRequestDTO
  ): Promise<ToolTestResponseDTO> {
    const toolDto = await this.getTool(actor.organizationId, idOrName);
    const domainTool = toDomainToolFromResponse(toolDto);
    const dryRunOutcome = await this.registry.dryRun(domainTool, body.input, body.simulatedOutput);

    if (!dryRunOutcome.inputValid) {
      throw new BadRequestException({
        status: 'error',
        message: 'Tool input validation failed against inputSchema',
        code: 'TOOL_INPUT_VALIDATION_ERROR',
        details: dryRunOutcome.validationErrors,
      });
    }

    if (!dryRunOutcome.outputValid) {
      throw new UnprocessableEntityException({
        status: 'error',
        message: 'Tool output validation failed against outputSchema',
        code: 'TOOL_OUTPUT_VALIDATION_ERROR',
        details: dryRunOutcome.validationErrors,
      });
    }

    const approvalsGranted = body.approvalsGranted ?? 0;
    const policy = this.policyEngine.evaluateToolRiskPolicy({
      tool: domainTool,
      approvalsGranted,
    });

    this.observability.createSpan('tool.dry_run_test', {
      organizationId: asOrganizationId(actor.organizationId),
      toolId: domainTool.id,
      actorType: 'user',
    });

    return {
      toolId: domainTool.id,
      toolName: domainTool.name,
      dryRun: true,
      inputValid: true,
      outputValid: true,
      validationErrors: [],
      output: dryRunOutcome.output,
      riskLevel: domainTool.riskLevel,
      isIrreversible: domainTool.isIrreversible,
      requiresDoubleApproval: policy.requiresDoubleApproval,
      requiredApprovals: policy.requiredApprovals,
      policyDecision: {
        allowed: policy.allowed,
        ...(policy.allowed ? {} : { requiresApproval: policy.requiresApproval ?? true }),
        ...(policy.reason !== undefined ? { reason: policy.reason } : {}),
      },
      durationMs: dryRunOutcome.durationMs,
    };
  }
}
