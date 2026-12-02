import { describe, expect, it } from 'vitest';

import {
  asAgentCredentialId,
  asAgentId,
  asExecutionId,
  asOrganizationId,
  asToolId,
} from '@nexus/shared';

import { Observability } from './index';

describe('@nexus/observability OpenTelemetry agent identity propagation', () => {
  const obs = new Observability();
  const orgId = asOrganizationId('11111111-1111-4111-8111-111111111111');
  const agentId = asAgentId('22222222-2222-4222-8222-222222222222');
  const credId = asAgentCredentialId('33333333-3333-4333-8333-333333333333');
  const execId = asExecutionId('44444444-4444-4444-8444-444444444444');
  const toolId = asToolId('55555555-5555-4555-8555-555555555555');

  it('should include agent identity attributes on spans directly and across nested async contexts', async () => {
    const directSpan = obs.createSpan('agent.tool.check', {
      agentId,
      organizationId: orgId,
      toolId,
      actorType: 'agent',
    });

    expect(directSpan.attributes).toEqual({
      'nexus.organization.id': orgId,
      'nexus.agent.id': agentId,
      'nexus.tool.id': toolId,
      'nexus.actor.type': 'agent',
    });

    const { result, span } = await obs.withAgentSpan(
      'execution.create',
      {
        agentId,
        organizationId: orgId,
        credentialId: credId,
        executionId: execId,
        actorType: 'agent',
      },
      async () => {
        const innerSpan = obs.createSpan('execution.enqueue');
        expect(innerSpan.attributes['nexus.agent.id']).toBe(agentId);
        expect(innerSpan.attributes['nexus.organization.id']).toBe(orgId);
        expect(innerSpan.attributes['nexus.agent.credential_id']).toBe(credId);
        return { accepted: true };
      }
    );

    expect(result).toEqual({ accepted: true });
    expect(span.name).toBe('execution.create');
    expect(span.attributes['nexus.agent.id']).toBe(agentId);
    expect(obs.getActiveContext()).toBeUndefined();
  });
});
