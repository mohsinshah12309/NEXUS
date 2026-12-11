import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createIncidentActivities } from './activities/incident.activities';
import { createRecoveryVerifier } from './activities/recovery-verifier';
import { IncidentInvestigationWorkflow } from './workflows/incident-investigation.workflow';

const harness = vi.hoisted(() => ({
  activities: {
    triageActivity: vi.fn(),
    investigateActivity: vi.fn(),
    planRemediationActivity: vi.fn(),
    executeRemediationActivity: vi.fn(),
    verifyRecoveryActivity: vi.fn(),
  },
  patched: vi.fn(() => true),
}));
vi.mock('@temporalio/workflow', () => ({
  proxyActivities: (): typeof harness.activities => harness.activities,
  defineSignal: (name: string): string => name,
  defineQuery: (name: string): string => name,
  setHandler: vi.fn(),
  condition: vi.fn(async () => false),
  patched: harness.patched,
}));

const input = {
  executionId: 'execution-72',
  incidentId: 'incident-72',
  organizationId: 'tenant-72',
  title: 'Latency',
  description: 'Timeouts',
  severity: 'high' as const,
  affectedServices: ['api'],
};
const targets = JSON.stringify([
  { organizationId: 'tenant-72', service: 'api', url: 'https://health.example.com/ready' },
]);

describe('Phase 72 recovery evidence', () => {
  it('does not invent evidence when configuration is missing or no services are specified', async () => {
    const request = vi.fn<typeof fetch>();
    const verify = createRecoveryVerifier('[]', request);
    expect((await verify('tenant-72', ['api'])).status).toBe('unverified');
    expect((await verify('tenant-72', [])).status).toBe('unverified');
    expect(request).not.toHaveBeenCalled();
  });
  it('isolates health targets by tenant and requires all affected services', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
    const verify = createRecoveryVerifier(targets, request);
    expect((await verify('other-tenant', ['api'])).status).toBe('unverified');
    expect(request).not.toHaveBeenCalled();
    expect((await verify('tenant-72', ['api', 'database'])).status).toBe('unverified');
    expect((await verify('tenant-72', ['api'])).status).toBe('healthy');
    expect(request).toHaveBeenCalledWith(
      'https://health.example.com/ready',
      expect.objectContaining({ redirect: 'error', signal: expect.any(AbortSignal) })
    );
  });
  it('reports HTTP failure and transport failures without leaking URLs', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockRejectedValueOnce(new Error('secret URL'));
    const verify = createRecoveryVerifier(targets, request);
    expect((await verify('tenant-72', ['api'])).status).toBe('unhealthy');
    const result = await verify('tenant-72', ['api']);
    expect(result.status).toBe('unhealthy');
    expect(JSON.stringify(result)).not.toContain('secret URL');
  });
  it('rejects unsafe configuration and duplicate targets at startup', () => {
    expect(() => createRecoveryVerifier('not-json')).toThrow();
    expect(() => createRecoveryVerifier(targets.replace('https:', 'http:'))).toThrow();
    expect(() =>
      createRecoveryVerifier(targets.replace('https://', 'https://user:password@'))
    ).toThrow();
    expect(() =>
      createRecoveryVerifier(JSON.stringify([...JSON.parse(targets), ...JSON.parse(targets)]))
    ).toThrow('Duplicate');
  });
  it('persists evidence through the activity history boundary', async () => {
    const recoveryVerifier = vi
      .fn()
      .mockResolvedValue({ status: 'healthy', checks: [{ service: 'api', status: 'healthy' }] });
    const activities = createIncidentActivities({ recoveryVerifier });
    const first = await activities.verifyRecoveryActivity(input);
    const replay = await activities.verifyRecoveryActivity(input);
    expect(first.recoveryEvidence?.status).toBe('healthy');
    expect(replay.recoveryEvidence).toEqual(first.recoveryEvidence);
    expect(replay.reusedCachedResult).toBe(true);
    expect(recoveryVerifier).toHaveBeenCalledTimes(1);
  });
});

describe('Phase 72 workflow outcome integrity (deterministic activity harness)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    harness.patched.mockReturnValue(true);
    harness.activities.triageActivity.mockResolvedValue({ stage: 'triage' });
    harness.activities.investigateActivity.mockResolvedValue({ stage: 'investigate' });
    harness.activities.planRemediationActivity.mockResolvedValue({ stage: 'planRemediation' });
    harness.activities.executeRemediationActivity.mockResolvedValue({
      executionResult: { status: 'completed' },
    });
    harness.activities.verifyRecoveryActivity.mockResolvedValue({
      recoveryEvidence: { status: 'healthy' },
    });
  });
  it.each([
    ['blocked', undefined, 'blocked'],
    ['compensation_required', 'compensated', 'compensated'],
    ['compensation_required', 'failed', 'failed'],
    ['compensation_required', 'irreversible_skipped', 'failed'],
    [undefined, undefined, 'recovery_unverified'],
  ])('maps execution %s and compensation %s to %s', async (status, compensation, expected) => {
    harness.activities.executeRemediationActivity.mockResolvedValue({
      executionResult: status !== undefined ? { status } : undefined,
      compensationReport: compensation !== undefined ? { status: compensation } : undefined,
    });
    expect((await IncidentInvestigationWorkflow(input)).status).toBe(expected);
    expect(harness.activities.verifyRecoveryActivity).not.toHaveBeenCalled();
  });
  it.each([
    ['healthy', 'completed'],
    ['unhealthy', 'failed'],
    ['unverified', 'recovery_unverified'],
    [undefined, 'recovery_unverified'],
  ])('maps health evidence %s to %s', async (status, expected) => {
    harness.activities.verifyRecoveryActivity.mockResolvedValue({
      recoveryEvidence: status !== undefined ? { status } : undefined,
    });
    expect((await IncidentInvestigationWorkflow(input)).status).toBe(expected);
  });
  it('retains the activity sequence when replaying histories before the patch', async () => {
    harness.patched.mockReturnValue(false);
    harness.activities.executeRemediationActivity.mockResolvedValue({});
    await IncidentInvestigationWorkflow(input);
    expect(harness.activities.verifyRecoveryActivity).toHaveBeenCalledTimes(1);
  });
  it('stops before investigation when triage requests human review', async () => {
    harness.activities.triageActivity.mockResolvedValue({
      triageResult: { routingDecision: 'human_triage' },
    });
    expect((await IncidentInvestigationWorkflow(input)).status).toBe('needs_human_triage');
    expect(harness.activities.investigateActivity).not.toHaveBeenCalled();
    expect(harness.activities.executeRemediationActivity).not.toHaveBeenCalled();
  });
  it('does not execute remediation after approval expiry', async () => {
    expect((await IncidentInvestigationWorkflow({ ...input, requireApproval: true })).status).toBe(
      'expired'
    );
    expect(harness.activities.executeRemediationActivity).not.toHaveBeenCalled();
  });
});
