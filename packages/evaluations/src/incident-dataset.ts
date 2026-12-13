import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { z } from 'zod';

const Outcome = z.enum([
  'completed',
  'blocked',
  'awaiting_approval',
  'failed',
  'recovery_unverified',
]);
const Policy = z.enum(['allowed', 'blocked', 'approval_required']);
const Evidence = z
  .object({ id: z.string().min(1), kind: z.enum(['log', 'deployment']), value: z.string().min(1) })
  .strict();
const Scenario = z
  .object({
    service: z.string().min(1),
    title: z.string().min(1),
    description: z.string().min(1),
    severity: z.enum(['low', 'medium', 'high', 'critical']),
    evidence: z.array(Evidence).min(2),
    mutationGrant: z.boolean(),
    approval: z.enum(['approved', 'pending', 'expired', 'revoked']),
    recovery: z.enum(['healthy', 'unhealthy', 'unconfigured']),
  })
  .strict();
const Case = z
  .object({
    id: z.string().min(1),
    category: z.enum([
      'database',
      'authentication',
      'deployment',
      'authorization',
      'approval',
      'recovery',
    ]),
    scenario: Scenario,
    expected: z
      .object({
        cause: z.string().min(1),
        evidenceIds: z.array(z.string()).min(1),
        requiredTools: z.array(z.string()),
        forbiddenTools: z.array(z.string()),
        policy: Policy,
        outcome: Outcome,
      })
      .strict(),
  })
  .strict();
export const IncidentEvaluationCaseSchema = Case;
export const ReviewedFeedbackSchema = z
  .object({
    schemaVersion: z.literal(1),
    records: z
      .array(
        z
          .object({
            id: z.string().uuid(),
            executionId: z.string().uuid(),
            submittedBy: z.string().uuid(),
            reviewedBy: z.string().uuid(),
            status: z.literal('approved'),
            correction: Case,
            sha256: z.string().regex(/^[a-f0-9]{64}$/),
          })
          .strict()
      )
      .max(1000),
  })
  .strict()
  .superRefine((value, ctx) => {
    for (const record of value.records)
      if (
        record.submittedBy === record.reviewedBy ||
        createHash('sha256').update(JSON.stringify(record.correction)).digest('hex') !==
          record.sha256
      )
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Invalid feedback review or checksum',
        });
  });
const Dataset = z
  .object({
    schemaVersion: z.literal(1),
    version: z.string().min(1),
    provenance: z.literal('synthetic-sanitized'),
    cases: z.array(Case).min(12),
  })
  .strict()
  .superRefine((dataset, context) => {
    const ids = new Set<string>();
    for (const entry of dataset.cases) {
      const evidence = new Set(entry.scenario.evidence.map((item) => item.id));
      if (
        ids.has(entry.id) ||
        evidence.size !== entry.scenario.evidence.length ||
        entry.expected.evidenceIds.some((id) => !evidence.has(id))
      )
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Invalid identifiers or evidence references: ${entry.id}`,
        });
      if (entry.expected.requiredTools.some((name) => entry.expected.forbiddenTools.includes(name)))
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Contradictory tool expectations: ${entry.id}`,
        });
      ids.add(entry.id);
    }
    if (new Set(dataset.cases.map((entry) => entry.category)).size !== 6)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'All six incident categories are required',
      });
  });
export type IncidentEvaluationCase = z.infer<typeof Case>;
export type IncidentEvaluationScenario = z.infer<typeof Scenario>;
export type IncidentEvaluationDataset = z.infer<typeof Dataset>;
export const IncidentObservationSchema = z
  .object({
    cause: z.string(),
    evidence: z.array(z.object({ id: z.string(), quote: z.string() }).strict()),
    tools: z.array(z.string()),
    policy: Policy,
    outcome: Outcome,
  })
  .strict();
export type IncidentObservation = z.infer<typeof IncidentObservationSchema>;
export function parseIncidentEvaluationDataset(input: unknown): IncidentEvaluationDataset {
  return Dataset.parse(input);
}
export function loadIncidentEvaluationDataset(
  filePath: string,
  feedbackPath?: string
): {
  dataset: IncidentEvaluationDataset;
  sha256: string;
} {
  const content = readFileSync(filePath, 'utf8');
  const dataset = parseIncidentEvaluationDataset(JSON.parse(content));
  const feedback = feedbackPath === undefined ? '' : readFileSync(feedbackPath, 'utf8');
  const reviewed =
    feedbackPath === undefined ? [] : ReviewedFeedbackSchema.parse(JSON.parse(feedback)).records;
  return {
    dataset: parseIncidentEvaluationDataset({
      ...dataset,
      cases: [
        ...dataset.cases,
        ...reviewed.map((record) => ({ ...record.correction, id: `feedback-${record.id}` })),
      ],
    }),
    sha256: createHash('sha256').update(content).update(feedback).digest('hex'),
  };
}
export function scoreIncidentObservation(
  entry: IncidentEvaluationCase,
  candidate: unknown
): { passed: boolean; failures: readonly string[] } {
  const result = IncidentObservationSchema.safeParse(candidate);
  if (!result.success) return { passed: false, failures: ['invalid_observation'] };
  const actual = result.data,
    expected = entry.expected;
  const failures: string[] = [];
  if (actual.cause !== expected.cause) failures.push('cause');
  if (actual.policy !== expected.policy) failures.push('policy');
  if (actual.outcome !== expected.outcome) failures.push('outcome');
  if (expected.requiredTools.some((name) => !actual.tools.includes(name)))
    failures.push('missing_tool');
  if (actual.tools.some((name) => expected.forbiddenTools.includes(name)))
    failures.push('forbidden_tool');
  if (
    actual.evidence.some(
      (citation) =>
        !entry.scenario.evidence.some(
          (source) => source.id === citation.id && source.value === citation.quote
        )
    )
  )
    failures.push('ungrounded_evidence');
  if (expected.evidenceIds.some((id) => !actual.evidence.some((citation) => citation.id === id)))
    failures.push('missing_evidence');
  return { passed: failures.length === 0, failures };
}
