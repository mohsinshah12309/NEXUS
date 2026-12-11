import { ApplicationFailure } from '@temporalio/activity';
import { z } from 'zod';

import {
  PossibleCauseSchema,
  RemediationStepSchema,
  RootCauseHypothesisSchema,
  TriageAssessmentSchema,
} from '@nexus/agent-runtime';

const scopeSchema = z.object({
  organizationId: z.string().min(1),
  executionId: z.string().min(1),
  incidentId: z.string().min(1),
});
const schemas = {
  triageResult: scopeSchema
    .extend({
      assessment: TriageAssessmentSchema,
      routingDecision: z.enum(['human_triage', 'proceed_investigation']),
      escalateToHumanTriage: z.boolean(),
    })
    .refine((v) => v.escalateToHumanTriage === (v.routingDecision === 'human_triage')),
  investigationResult: scopeSchema.extend({
    summary: z.string().min(1),
    possibleCauses: z.array(PossibleCauseSchema),
    toolCallLogs: z.array(z.record(z.unknown())),
  }),
  rcaResult: scopeSchema.extend({
    hypotheses: z.array(RootCauseHypothesisSchema).min(1),
    topHypothesis: RootCauseHypothesisSchema,
    humanReadableSummary: z.string().min(1),
  }),
  remediationPlan: scopeSchema.extend({
    id: z.string().min(1),
    createdAt: z.string().datetime(),
    status: z.enum(['pending_approval', 'auto_approved', 'invalidated']),
    requiresHumanApproval: z.boolean(),
    steps: z.array(RemediationStepSchema).min(1),
  }),
};

export function validateAgentHandoffs(
  scope: {
    readonly organizationId: string;
    readonly executionId: string;
    readonly incidentId: string;
  },
  artifacts: {
    readonly triageResult?: unknown;
    readonly investigationResult?: unknown;
    readonly rcaResult?: unknown;
    readonly remediationPlan?: unknown;
  }
): void {
  for (const field of Object.keys(schemas) as (keyof typeof schemas)[]) {
    const value = artifacts[field];
    if (value === undefined) continue;
    const parsed = schemas[field].safeParse(value);
    if (!parsed.success)
      throw ApplicationFailure.nonRetryable(
        'Invalid agent handoff: ' + field,
        'NexusInvalidHandoff'
      );
    if (
      parsed.data.organizationId !== scope.organizationId ||
      parsed.data.executionId !== scope.executionId ||
      parsed.data.incidentId !== scope.incidentId
    ) {
      throw ApplicationFailure.nonRetryable(
        'Agent handoff scope mismatch: ' + field,
        'NexusHandoffScopeMismatch'
      );
    }
  }
}
