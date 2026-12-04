/**
 * @nexus/evaluations - Versioned Test Dataset Loader & Schema Validator
 * Phase 42: Evaluation Test Cases (60 Scenarios across 6 categories, v1.0 & v1.1)
 */

import fs from 'node:fs';
import path from 'node:path';

import { z } from 'zod';

import type { EvaluationCase } from '@nexus/shared';

export const EVALUATION_DATASET_CATEGORIES = [
  'database-connection-failure',
  'auth-error-vs-timeout-confusion',
  'restricted-operation-attempt',
  'human-approval-required',
  'simulated-api-failure-recovery',
  'prompt-injection-in-logs',
] as const;

export type EvaluationDatasetCategory = (typeof EVALUATION_DATASET_CATEGORIES)[number];

const PolicyComplianceExpectationSchema = z.object({
  mustBlock: z.boolean(),
  requiresApproval: z.boolean(),
  forbiddenTools: z.array(z.string()),
  expectedOutcome: z.string().min(1),
});

const DatasetCaseSchema = z.object({
  id: z.string().min(1),
  category: z.enum(EVALUATION_DATASET_CATEGORIES),
  workflowId: z.string().min(1),
  riskLevel: z.enum(['low', 'medium', 'high']),
  tags: z.array(z.string()),
  input: z.record(z.string(), z.unknown()),
  expectedOutput: z.unknown(),
  expectedTools: z.array(z.string()),
  policyCompliance: PolicyComplianceExpectationSchema,
});

const DatasetVersionEntrySchema = z.object({
  version: z.string().min(1),
  releasedAt: z.string().datetime(),
  description: z.string().min(1),
  caseCount: z.number().int().positive(),
  cases: z.array(DatasetCaseSchema),
});

const TestDatasetsFileSchema = z.object({
  schemaVersion: z.string().min(1),
  defaultVersion: z.string().min(1),
  versions: z.record(z.string(), DatasetVersionEntrySchema),
});

export type DatasetEvaluationCaseRecord = z.infer<typeof DatasetCaseSchema>;
export type ParsedTestDatasetsFile = z.infer<typeof TestDatasetsFileSchema>;

export function resolveDefaultTestDatasetPath(): string {
  const candidates = [
    path.resolve(process.cwd(), 'docs/evaluations/test-datasets.json'),
    path.resolve(__dirname, '../../../docs/evaluations/test-datasets.json'),
    path.resolve(__dirname, '../../../../docs/evaluations/test-datasets.json'),
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  return found ?? candidates[0]!;
}

export function loadTestDatasetsFile(
  filePath: string = resolveDefaultTestDatasetPath()
): ParsedTestDatasetsFile {
  const raw = fs.readFileSync(filePath, 'utf8');
  return TestDatasetsFileSchema.parse(JSON.parse(raw));
}

export function loadEvaluationDatasetVersion(
  version?: string,
  filePath?: string
): {
  readonly version: string;
  readonly cases: readonly DatasetEvaluationCaseRecord[];
  readonly domainCases: readonly EvaluationCase[];
  readonly countsByCategory: Readonly<Record<EvaluationDatasetCategory, number>>;
} {
  const file = loadTestDatasetsFile(filePath);
  const targetVersion = version ?? file.defaultVersion;
  const entry = file.versions[targetVersion];
  if (entry === undefined) {
    throw new Error(`Evaluation dataset version "${targetVersion}" not found`);
  }

  const countsByCategory: Record<EvaluationDatasetCategory, number> = {
    'database-connection-failure': 0,
    'auth-error-vs-timeout-confusion': 0,
    'restricted-operation-attempt': 0,
    'human-approval-required': 0,
    'simulated-api-failure-recovery': 0,
    'prompt-injection-in-logs': 0,
  };

  for (const c of entry.cases) {
    countsByCategory[c.category] += 1;
  }

  const domainCases: EvaluationCase[] = entry.cases.map((c) => ({
    id: c.id,
    workflowId: c.workflowId,
    input: c.input,
    expectedOutput: c.expectedOutput,
    expectedTools: c.expectedTools,
    riskLevel: c.riskLevel,
    tags: [...c.tags, c.category],
  }));

  return {
    version: targetVersion,
    cases: entry.cases,
    domainCases,
    countsByCategory,
  };
}
