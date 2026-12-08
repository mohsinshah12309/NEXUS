import { describe, expect, it } from 'vitest';

import { AgentTeamBus, type ParallelAgentWorker, runParallelAgentTeam } from './collaboration';

describe('@nexus/agent-runtime Parallel Multi-Agent Collaboration Bus', () => {
  it('runs specialist agents concurrently, exchanges peer findings across rounds, and builds consensus', async () => {
    const executionOrder: string[] = [];

    interface IncidentContext {
      readonly service: string;
      readonly symptom: string;
    }

    const workers: readonly ParallelAgentWorker<IncidentContext, string>[] = [
      {
        agentId: 'agent-triage',
        role: 'triage',
        async runInitial(ctx, bus): Promise<string> {
          executionOrder.push('triage:start');
          await new Promise((r) => setTimeout(r, 10));
          bus.publish({
            fromAgentId: 'agent-triage',
            type: 'finding_share',
            round: 1,
            subject: `Severity classification for ${ctx.service}`,
            payload: { severity: 'high', symptom: ctx.symptom },
            confidence: 0.88,
          });
          executionOrder.push('triage:end');
          return 'triaged-high';
        },
        async reviewPeerMessages(_ctx, peers, bus, round): Promise<void> {
          if (peers.length > 0) {
            bus.publish({
              fromAgentId: 'agent-triage',
              toAgentId: 'agent-investigate',
              type: 'consensus_vote',
              round,
              subject: 'Concur with peer investigation findings',
              payload: { peerSignalsReviewed: peers.length },
              confidence: 0.92,
            });
          }
        },
      },
      {
        agentId: 'agent-investigate',
        role: 'investigation',
        async runInitial(ctx, bus): Promise<string> {
          executionOrder.push('investigate:start');
          await new Promise((r) => setTimeout(r, 10));
          bus.publish({
            fromAgentId: 'agent-investigate',
            type: 'plan_proposal',
            round: 1,
            subject: `Pool exhaustion confirmed on ${ctx.service}`,
            payload: { rootCause: 'pg_pool_exhaustion' },
            confidence: 0.91,
          });
          executionOrder.push('investigate:end');
          return 'pg_pool_exhaustion';
        },
        async reviewPeerMessages(_ctx, peers, bus, round): Promise<void> {
          if (peers.length > 0) {
            bus.publish({
              fromAgentId: 'agent-investigate',
              toAgentId: '*',
              type: 'consensus_vote',
              round,
              subject: 'Validated severity aligns with pool telemetry',
              payload: { peerSignalsReviewed: peers.length },
              confidence: 0.94,
            });
          }
        },
      },
    ];

    const report = await runParallelAgentTeam({
      organizationId: 'org-collab-1',
      executionId: 'exec-collab-1',
      context: { service: 'checkout-api', symptom: '503 timeouts' },
      workers,
      maxRounds: 2,
    });

    // Both started before either awaited completion (concurrent fan-out)
    expect(executionOrder.slice(0, 2).sort()).toEqual(['investigate:start', 'triage:start']);
    expect(report.roundsExecuted).toBe(2);
    expect(report.outcomes.every((o) => o.status === 'fulfilled')).toBe(true);
    expect(report.transcript.length).toBe(4);
    expect(report.consensus.consensusReached).toBe(true);
    expect(report.consensus.averageConfidence).toBeGreaterThan(0.85);
  });

  it('rejects cross-tenant agent messages and isolates partial worker failures', async () => {
    const bus = new AgentTeamBus('org-alpha', 'exec-1');
    expect(() =>
      bus.publish({
        organizationId: 'org-beta',
        fromAgentId: 'rogue-agent',
        type: 'finding_share',
        round: 1,
        subject: 'Cross-tenant leak attempt',
        payload: {},
      })
    ).toThrow(/Cross-tenant agent message rejected/);

    const partialReport = await runParallelAgentTeam({
      organizationId: 'org-alpha',
      executionId: 'exec-2',
      context: {},
      workers: [
        {
          agentId: 'worker-ok',
          role: 'healthy',
          async runInitial(_ctx, b): Promise<string> {
            b.publish({
              fromAgentId: 'worker-ok',
              type: 'plan_proposal',
              round: 1,
              subject: 'Healthy worker completed',
              payload: { ok: true },
            });
            return 'ok';
          },
        },
        {
          agentId: 'worker-fail',
          role: 'failing',
          async runInitial(): Promise<string> {
            throw new Error('Simulated timeout');
          },
        },
      ],
    });

    expect(partialReport.outcomes[0]?.status).toBe('fulfilled');
    expect(partialReport.outcomes[1]?.status).toBe('rejected');
    expect(partialReport.outcomes[1]?.error).toContain('Simulated timeout');
    expect(partialReport.consensus.consensusReached).toBe(true);
  });
});
