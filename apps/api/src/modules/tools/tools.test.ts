import crypto from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { BUILTIN_TOOL_NAMES, asOrganizationId, asUserId } from '@nexus/shared';

import { ToolsService } from './tools.service';
import { type CreateToolRecordInput, type ToolRecord, ToolsStore } from './tools.store';

class InMemoryToolsStore extends ToolsStore {
  readonly rows = new Map<string, ToolRecord>();

  async createToolScoped(input: CreateToolRecordInput): Promise<ToolRecord> {
    const exists = Array.from(this.rows.values()).some(
      (r) => r.organizationId === input.organizationId && r.name === input.name
    );
    if (exists) {
      throw new ConflictException(`Tool "${input.name}" already exists in this organization`);
    }

    const now = new Date();
    const record: ToolRecord = {
      id: crypto.randomUUID(),
      organizationId: input.organizationId,
      name: input.name,
      description: input.description,
      category: input.category,
      provider: input.provider,
      riskLevel: input.riskLevel,
      isIrreversible: input.isIrreversible,
      inputSchema: input.inputSchema,
      outputSchema: input.outputSchema,
      examples: input.examples,
      endpoint: input.endpoint ?? null,
      createdBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
    };
    this.rows.set(record.id, record);
    return record;
  }

  async listToolsScoped(organizationId: string): Promise<readonly ToolRecord[]> {
    return Array.from(this.rows.values()).filter((r) => r.organizationId === organizationId);
  }

  async findToolByIdOrNameScoped(
    organizationId: string,
    idOrName: string
  ): Promise<ToolRecord | undefined> {
    return Array.from(this.rows.values()).find(
      (r) => r.organizationId === organizationId && (r.id === idOrName || r.name === idOrName)
    );
  }
}

describe('Phase 15 Tool Registry unit tests', () => {
  const orgA = asOrganizationId('11111111-1111-4111-8111-111111111111');
  const orgB = asOrganizationId('22222222-2222-4222-8222-222222222222');
  const adminUser = {
    userId: asUserId('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
    organizationId: orgA,
    email: 'admin@nexus.dev',
    role: 'admin' as const,
  };

  it('lists all 6 built-in tools, filters by risk/category, and inspects schema & examples', async () => {
    const store = new InMemoryToolsStore();
    const service = new ToolsService(store);

    const all = await service.listTools(orgA);
    expect(all.map((t) => t.name)).toEqual([...BUILTIN_TOOL_NAMES]);

    const highRisk = await service.listTools(orgA, { riskLevel: 'high' });
    expect(highRisk.map((t) => t.name)).toEqual(['restart-service', 'rollback-deployment']);

    const readLogs = await service.getTool(orgA, 'read-logs');
    expect(readLogs.builtIn).toBe(true);
    expect(readLogs.examples.length).toBeGreaterThan(0);
    expect(readLogs.requiredApprovals).toBe(0);
  });

  it('registers custom org tools, prevents built-in override & SSRF, isolates orgs, and validates dry-runs with double approval policy', async () => {
    const store = new InMemoryToolsStore();
    const service = new ToolsService(store);

    // Reserved built-in name rejected
    await expect(
      service.registerTool(adminUser, {
        name: 'read-logs',
        description: 'Collision test',
        category: 'database',
        provider: 'internal',
        riskLevel: 'low',
        isIrreversible: false,
        inputSchema: { type: 'object' },
        outputSchema: { type: 'object' },
        examples: [],
      })
    ).rejects.toBeInstanceOf(ConflictException);

    // SSRF metadata IP blocked
    await expect(
      service.registerTool(adminUser, {
        name: 'ssrf-probe',
        description: 'Blocked metadata endpoint',
        category: 'http',
        provider: 'http',
        riskLevel: 'high',
        isIrreversible: false,
        endpoint: 'http://169.254.169.254/latest/meta-data',
        inputSchema: { type: 'object' },
        outputSchema: { type: 'object' },
        examples: [],
      })
    ).rejects.toBeInstanceOf(BadRequestException);

    const registered = await service.registerTool(adminUser, {
      name: 'delete-tenant-index',
      description: 'Irreversible index deletion',
      category: 'database',
      provider: 'http',
      riskLevel: 'high',
      isIrreversible: true,
      endpoint: 'https://ops.example.com/indices/delete',
      inputSchema: {
        type: 'object',
        required: ['indexName'],
        additionalProperties: false,
        properties: {
          indexName: { type: 'string', minLength: 3 },
        },
      },
      outputSchema: {
        type: 'object',
        required: ['deleted', 'indexName'],
        additionalProperties: false,
        properties: {
          deleted: { type: 'boolean' },
          indexName: { type: 'string' },
        },
      },
      examples: [
        {
          description: 'Delete orphaned index',
          input: { indexName: 'logs-2025' },
          output: { deleted: true, indexName: 'logs-2025' },
        },
      ],
    });

    expect(registered.builtIn).toBe(false);
    expect(registered.requiresDoubleApproval).toBe(true);
    expect(registered.requiredApprovals).toBe(2);

    // Org B cannot access Org A's custom tool
    await expect(service.getTool(orgB, registered.id)).rejects.toBeInstanceOf(NotFoundException);

    // Dry-run rejects invalid input
    await expect(
      service.testTool(adminUser, registered.id, { input: { indexName: 'a' } })
    ).rejects.toBeInstanceOf(BadRequestException);

    // Dry-run rejects invalid simulated output
    await expect(
      service.testTool(adminUser, registered.id, {
        input: { indexName: 'logs-2025' },
        simulatedOutput: { deleted: 'yes', indexName: 'logs-2025' },
      })
    ).rejects.toBeInstanceOf(UnprocessableEntityException);

    // Dry-run shows double approval required when approvalsGranted < 2
    const needsTwo = await service.testTool(adminUser, registered.id, {
      input: { indexName: 'logs-2025' },
      approvalsGranted: 1,
    });
    expect(needsTwo.dryRun).toBe(true);
    expect(needsTwo.inputValid).toBe(true);
    expect(needsTwo.outputValid).toBe(true);
    expect(needsTwo.requiresDoubleApproval).toBe(true);
    expect(needsTwo.requiredApprovals).toBe(2);
    expect(needsTwo.policyDecision.allowed).toBe(false);

    const satisfied = await service.testTool(adminUser, registered.id, {
      input: { indexName: 'logs-2025' },
      approvalsGranted: 2,
    });
    expect(satisfied.policyDecision.allowed).toBe(true);
  });
});
