import type { ExecutionContext } from '@nestjs/common';
import { HttpException, HttpStatus } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { PolicyEngine } from '@nexus/policy-engine';
import { asAgentId, asOrganizationId, selectCanaryCohort } from '@nexus/shared';

import {
  EXECUTION_EXPLORER_RATE_LIMIT,
  OrgRateLimitGuard,
} from '../../apps/api/src/modules/executions/org-rate-limit.guard';

function createMockHttpContext(organizationId: string): {
  context: ExecutionContext;
  headersWritten: Record<string, string>;
} {
  const headersWritten: Record<string, string> = {};
  const req = { user: { organizationId }, headers: {} };
  const res = {
    setHeader: (name: string, value: string): void => {
      headersWritten[name] = value;
    },
  };
  const context = {
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => res,
    }),
  } as unknown as ExecutionContext;
  return { context, headersWritten };
}

describe('Pressure, Stress & Non-Functional SLA Verification', () => {
  it('STRESS-01: OrgRateLimitGuard sustains 100 burst calls/org, blocks 101st with 429, and isolates other orgs', () => {
    const guard = new OrgRateLimitGuard();
    const orgA = 'org-stress-alpha';
    const orgB = 'org-stress-beta';

    for (let i = 0; i < EXECUTION_EXPLORER_RATE_LIMIT; i += 1) {
      const { context, headersWritten } = createMockHttpContext(orgA);
      expect(guard.canActivate(context)).toBe(true);
      if (i === EXECUTION_EXPLORER_RATE_LIMIT - 1) {
        expect(headersWritten['X-RateLimit-Remaining']).toBe('0');
      }
    }

    const { context: overflowCtx } = createMockHttpContext(orgA);
    let thrownStatus: number | undefined;
    try {
      guard.canActivate(overflowCtx);
    } catch (err: unknown) {
      if (err instanceof HttpException) {
        thrownStatus = err.getStatus();
      }
    }
    expect(thrownStatus).toBe(HttpStatus.TOO_MANY_REQUESTS);

    const { context: orgBCtx, headersWritten: orgBHeaders } = createMockHttpContext(orgB);
    expect(guard.canActivate(orgBCtx)).toBe(true);
    expect(orgBHeaders['X-RateLimit-Remaining']).toBe('99');
  });

  it('PERF-01: PolicyEngine executes 250 mixed policy-as-code evaluations within 150ms budget', () => {
    const engine = new PolicyEngine();
    const orgId = asOrganizationId('22222222-2222-4222-8222-222222222222');
    const agentId = asAgentId('11111111-1111-4111-8111-111111111111');

    const startNs = process.hrtime.bigint();
    for (let i = 0; i < 250; i += 1) {
      const action = i % 3 === 0 ? 'delete_records' : i % 3 === 1 ? 'restart-service' : 'read-logs';
      const result = engine.evaluatePolicyAsCode({
        request: {
          organizationId: orgId,
          agentId,
          action,
          resource: 'prod-cluster',
          environment: 'production',
        },
        context: {
          budgetExceeded: false,
        },
      });
      if (action === 'delete_records') {
        expect(result.allowed).toBe(false);
      } else if (action === 'restart-service') {
        expect(result.requiresApproval).toBe(true);
      } else {
        expect(result.allowed).toBe(true);
      }
    }
    const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
    expect(elapsedMs).toBeLessThan(150);
  });

  it('SCALE-01: selectCanaryCohort maintains statistical balance (~20%) and zero drift across 1000 keys', () => {
    let canaryHits = 0;
    for (let i = 0; i < 1000; i += 1) {
      const key = `stress-routing-key-${i}`;
      const first = selectCanaryCohort(key, 20);
      const repeat = selectCanaryCohort(key, 20);
      expect(first).toBe(repeat);
      if (first === 'canary') canaryHits += 1;
    }
    expect(canaryHits).toBeGreaterThanOrEqual(140);
    expect(canaryHits).toBeLessThanOrEqual(260);
  });
});
