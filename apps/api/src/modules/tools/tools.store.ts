/**
 * @nexus/api - Tool Registry Persistence Abstraction
 * Phase 15: Tenant-scoped custom tool persistence
 */

import type {
  JsonSchemaObject,
  ToolCategory,
  ToolExample,
  ToolProvider,
  ToolRiskLevel,
} from '@nexus/shared';

export interface ToolRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly name: string;
  readonly description: string;
  readonly category: ToolCategory;
  readonly provider: ToolProvider;
  readonly riskLevel: ToolRiskLevel;
  readonly isIrreversible: boolean;
  readonly inputSchema: JsonSchemaObject;
  readonly outputSchema: JsonSchemaObject;
  readonly examples: readonly ToolExample[];
  readonly endpoint: string | null;
  readonly createdBy: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface CreateToolRecordInput {
  readonly organizationId: string;
  readonly name: string;
  readonly description: string;
  readonly category: ToolCategory;
  readonly provider: ToolProvider;
  readonly riskLevel: ToolRiskLevel;
  readonly isIrreversible: boolean;
  readonly inputSchema: JsonSchemaObject;
  readonly outputSchema: JsonSchemaObject;
  readonly examples: readonly ToolExample[];
  readonly endpoint?: string | undefined;
  readonly createdBy: string;
}

export abstract class ToolsStore {
  abstract createToolScoped(input: CreateToolRecordInput): Promise<ToolRecord>;

  abstract listToolsScoped(organizationId: string): Promise<readonly ToolRecord[]>;

  abstract findToolByIdOrNameScoped(
    organizationId: string,
    idOrName: string
  ): Promise<ToolRecord | undefined>;
}
