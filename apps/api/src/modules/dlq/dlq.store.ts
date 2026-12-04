/**
 * @nexus/api - Dead Letter Queue Persistence Contract
 * Phase 35: Dead Letter Queue for Failed Executions
 */

import type { DlqResolutionStatus } from '@nexus/shared';

export interface DlqRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly executionId: string;
  readonly agentId: string | null;
  readonly toolId: string | null;
  readonly errorType: string;
  readonly failureReason: string;
  readonly failedAt: Date;
  readonly retryCount: number;
  readonly maxRetries: number;
  readonly resolutionStatus: DlqResolutionStatus;
  readonly escalatedTo: string | null;
  readonly resolvedBy: string | null;
  readonly resolvedAt: Date | null;
  readonly resolutionNotes: string | null;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface EnqueueDlqInput {
  readonly organizationId: string;
  readonly executionId: string;
  readonly agentId?: string | null | undefined;
  readonly toolId?: string | null | undefined;
  readonly errorType: string;
  readonly failureReason: string;
  readonly retryCount: number;
  readonly maxRetries: number;
  readonly metadata?: Readonly<Record<string, unknown>> | undefined;
}

export interface ListDlqFilter {
  readonly organizationId: string;
  readonly resolutionStatus?: DlqResolutionStatus | undefined;
  readonly agentId?: string | undefined;
  readonly toolId?: string | undefined;
  readonly errorType?: string | undefined;
  readonly limit?: number | undefined;
}

export interface UpdateDlqResolutionInput {
  readonly organizationId: string;
  readonly id: string;
  readonly resolutionStatus: DlqResolutionStatus;
  readonly retryCount?: number | undefined;
  readonly escalatedTo?: string | null | undefined;
  readonly resolvedBy?: string | null | undefined;
  readonly resolvedAt?: Date | null | undefined;
  readonly resolutionNotes?: string | null | undefined;
}

export abstract class DlqStore {
  abstract enqueueScoped(input: EnqueueDlqInput): Promise<DlqRecord>;

  abstract findByIdScoped(organizationId: string, id: string): Promise<DlqRecord | undefined>;

  abstract listScoped(filter: ListDlqFilter): Promise<readonly DlqRecord[]>;

  abstract updateResolutionScoped(input: UpdateDlqResolutionInput): Promise<DlqRecord | undefined>;
}
