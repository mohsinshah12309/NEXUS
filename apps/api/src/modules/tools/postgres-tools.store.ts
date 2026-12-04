/**
 * @nexus/api - PostgreSQL Tool Registry Store (Drizzle ORM)
 * Phase 15: Tenant-scoped custom tool storage in PostgreSQL
 */

import { ConflictException, Injectable } from '@nestjs/common';
import { asc, eq, or } from 'drizzle-orm';

import { type ToolRow, tools } from '@nexus/shared';

import { DatabaseService } from '../../database/database.service';
import { TenantScopedPgRepository } from '../../database/tenant-scoped.repository';

import { type CreateToolRecordInput, type ToolRecord, ToolsStore } from './tools.store';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const TOOL_SELECT_COLUMNS = {
  id: tools.id,
  organizationId: tools.organizationId,
  name: tools.name,
  description: tools.description,
  category: tools.category,
  provider: tools.provider,
  riskLevel: tools.riskLevel,
  isIrreversible: tools.isIrreversible,
  inputSchema: tools.inputSchema,
  outputSchema: tools.outputSchema,
  examples: tools.examples,
  endpoint: tools.endpoint,
  createdBy: tools.createdBy,
  createdAt: tools.createdAt,
  updatedAt: tools.updatedAt,
} as const;

function mapToolRow(row: ToolRow): ToolRecord {
  return {
    id: row.id,
    organizationId: row.organizationId,
    name: row.name,
    description: row.description,
    category: row.category,
    provider: row.provider,
    riskLevel: row.riskLevel,
    isIrreversible: row.isIrreversible,
    inputSchema: row.inputSchema,
    outputSchema: row.outputSchema,
    examples: row.examples,
    endpoint: row.endpoint,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const pgCode = (error as { code?: unknown }).code;
  if (pgCode === '23505') {
    return true;
  }
  const cause = (error as { cause?: { code?: unknown } }).cause;
  return cause?.code === '23505';
}

@Injectable()
export class PostgresToolsStore extends TenantScopedPgRepository implements ToolsStore {
  constructor(private readonly databaseService: DatabaseService) {
    super();
  }

  async createToolScoped(input: CreateToolRecordInput): Promise<ToolRecord> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(input.organizationId);

    try {
      const rows = await db
        .insert(tools)
        .values({
          organizationId: scopedOrgId,
          name: input.name,
          description: input.description,
          category: input.category,
          provider: input.provider,
          riskLevel: input.riskLevel,
          isIrreversible: input.isIrreversible,
          inputSchema: input.inputSchema,
          outputSchema: input.outputSchema,
          examples: [...input.examples],
          endpoint: input.endpoint ?? null,
          createdBy: input.createdBy,
        })
        .returning(TOOL_SELECT_COLUMNS);

      const created = rows[0];
      if (created === undefined) {
        throw new Error('Failed to persist tool definition');
      }
      return mapToolRow(created);
    } catch (error: unknown) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(`Tool "${input.name}" already exists in this organization`);
      }
      throw error;
    }
  }

  async listToolsScoped(organizationId: string): Promise<readonly ToolRecord[]> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const rows = await db
      .select(TOOL_SELECT_COLUMNS)
      .from(tools)
      .where(this.scopeWhere(tools.organizationId, scopedOrgId))
      .orderBy(asc(tools.name));

    return rows.map(mapToolRow);
  }

  async findToolByIdOrNameScoped(
    organizationId: string,
    idOrName: string
  ): Promise<ToolRecord | undefined> {
    const db = this.databaseService.getDb();
    const scopedOrgId = this.requireOrganizationId(organizationId);
    const predicate = UUID_REGEX.test(idOrName)
      ? or(eq(tools.id, idOrName), eq(tools.name, idOrName))
      : eq(tools.name, idOrName);

    const rows = await db
      .select(TOOL_SELECT_COLUMNS)
      .from(tools)
      .where(this.scopeWhere(tools.organizationId, scopedOrgId, predicate));

    const row = rows[0];
    return row !== undefined ? mapToolRow(row) : undefined;
  }
}
