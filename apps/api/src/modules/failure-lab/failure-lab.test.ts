import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import { asOrganizationId, asUserId, type AuthenticatedUser } from '@nexus/shared';

import type { AuditService } from '../audit/audit.service';

import { FailureLabService } from './failure-lab.service';
import type { ChaosExperimentRecord, FailureLabStore } from './failure-lab.store';

class InMemoryFailureLabStore implements FailureLabStore {
  public readonly items: ChaosExperimentRecord[] = [];

  async createExperimentScoped(
    input: Omit<ChaosExperimentRecord, 'id' | 'createdAt'>
  ): Promise<ChaosExperimentRecord> {
    const rec: ChaosExperimentRecord = {
      ...input,
      id: `chaos-${this.items.length + 1}`,
      createdAt: new Date(),
    };
    this.items.unshift(rec);
    return rec;
  }

  async listExperimentsScoped(organizationId: string): Promise<readonly ChaosExperimentRecord[]> {
    return this.items.filter((i) => i.organizationId === organizationId);
  }
}

const ADMIN: AuthenticatedUser = {
  userId: asUserId('11111111-1111-4111-8111-111111111111'),
  organizationId: asOrganizationId('22222222-2222-4222-8222-222222222222'),
  email: 'chaos@nexus.dev',
  role: 'admin',
};

describe('Phase 54 Failure Lab Chaos Service unit tests', () => {
  it('blocks production chaos by default and executes staging scenarios with resilience scoring', async () => {
    const store = new InMemoryFailureLabStore();
    const recordSecurityEvent = vi.fn().mockResolvedValue({ id: 'aud-1' });
    const service = new FailureLabService(store, {
      recordSecurityEvent,
    } as unknown as AuditService);

    await expect(
      service.runExperiment(ADMIN, {
        targetAgentId: 'agent-triage',
        scenario: 'llm_timeout',
        environment: 'production',
        probability: 0.5,
        durationSeconds: 30,
        allowProductionOverride: false,
      })
    ).rejects.toThrow(ForbiddenException);

    const ran = await service.runExperiment(ADMIN, {
      targetAgentId: 'agent-triage',
      scenario: 'worker_crash',
      environment: 'staging',
      probability: 0.4,
      durationSeconds: 40,
      allowProductionOverride: false,
    });
    expect(ran.resilienceScorePct).toBe(100);
    expect(ran.recoveryTimeMs).toBeGreaterThan(0);

    const list = await service.listExperiments(ADMIN.organizationId);
    expect(list.items).toHaveLength(1);
    expect(list.overallResilienceScorePct).toBe(100);
  });
});
