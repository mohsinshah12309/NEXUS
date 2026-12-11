import { describe, expect, it, vi } from 'vitest';

import {
  InvestigationAgent,
  type InvestigationResult,
  type TriageAgentResult,
} from '@nexus/agent-runtime';
import { MockLLMProvider } from '@nexus/ai-core';

import { validateAgentHandoffs } from './activities/agent-handoffs';
import { createIncidentActivities } from './activities/incident.activities';

const scope = { organizationId: 'tenant', executionId: 'execution', incidentId: 'incident' };
const triage: TriageAgentResult = {
  ...scope,
  agentId: 'triage',
  assessment: {
    severityAssessment: 'critical',
    affectedServices: ['api'],
    urgency: 'immediate',
    suggestedTools: ['read-logs', 'delete-all'],
    confidence: 0.95,
    reasoning: 'Evidence',
  },
  escalateToHumanTriage: false,
  routingDecision: 'proceed_investigation',
  readOnlyToolsExecuted: [],
  tokenUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
  model: 'test',
  provider: 'test',
  traceSpanId: 'trace',
  completedAt: new Date().toISOString(),
};
const investigation: InvestigationResult = {
  ...scope,
  agentId: 'investigate',
  possibleCauses: [{ cause: 'Timeouts', evidence: ['log'], confidence: 0.8 }],
  summary: 'Timeouts',
  toolCallLogs: [],
  distinctToolsUsed: [],
  iterations: 1,
  promptInjectionSignalsDetected: 0,
  totalTokens: 0,
  traceSpanId: 'trace',
  completedAt: new Date().toISOString(),
};

describe('Phase 75 validated agent handoffs', () => {
  it.each(['organizationId', 'executionId', 'incidentId'] as const)(
    'rejects a mismatched %s before invoking the next agent',
    async (field) => {
      const investigationAgent = new InvestigationAgent({ llmProvider: new MockLLMProvider() });
      const invoke = vi.spyOn(investigationAgent, 'investigate').mockResolvedValue(investigation);
      const activities = createIncidentActivities({ investigationAgent });
      await expect(
        activities.investigateActivity({
          ...scope,
          title: 'Incident',
          description: 'Test',
          severity: 'high',
          affectedServices: ['api'],
          triageResult: { ...triage, [field]: 'wrong' },
        })
      ).rejects.toMatchObject({ type: 'NexusHandoffScopeMismatch', nonRetryable: true });
      expect(invoke).not.toHaveBeenCalled();
    }
  );
  it('passes triage severity and only already-authorized suggested tools', async () => {
    const investigationAgent = new InvestigationAgent({ llmProvider: new MockLLMProvider() });
    const invoke = vi.spyOn(investigationAgent, 'investigate').mockResolvedValue(investigation);
    const activities = createIncidentActivities({ investigationAgent });
    await activities.investigateActivity({
      ...scope,
      title: 'Incident',
      description: 'Test',
      severity: 'high',
      affectedServices: ['api'],
      toolPermissions: ['read-logs'],
      triageResult: triage,
    });
    expect(invoke).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: 'critical',
        suggestedTools: ['read-logs'],
        affectedServices: ['api'],
      })
    );
  });
  it('rejects inconsistent triage routing and invalid structured output', () => {
    expect(() =>
      validateAgentHandoffs(scope, { triageResult: { ...triage, escalateToHumanTriage: true } })
    ).toThrow('Invalid agent handoff');
    expect(() =>
      validateAgentHandoffs(scope, {
        investigationResult: {
          ...investigation,
          possibleCauses: [{ cause: 'bad', evidence: [], confidence: 9 }],
        },
      })
    ).toThrow('Invalid agent handoff');
  });
  it('rejects a cross-tenant producer result before saving a checkpoint', async () => {
    const investigationAgent = new InvestigationAgent({ llmProvider: new MockLLMProvider() });
    vi.spyOn(investigationAgent, 'investigate').mockResolvedValue({
      ...investigation,
      organizationId: 'other',
    });
    const activities = createIncidentActivities({ investigationAgent });
    await expect(
      activities.investigateActivity({
        ...scope,
        title: 'Incident',
        description: 'Test',
        severity: 'high',
        affectedServices: ['api'],
      })
    ).rejects.toMatchObject({ type: 'NexusHandoffScopeMismatch' });
  });
});
