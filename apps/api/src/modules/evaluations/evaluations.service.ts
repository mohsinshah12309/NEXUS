/**
 * @nexus/api - Offline Evaluations Service
 * Phase 41: Executes deterministic / judge evaluation suites, computes regression deltas & persists reports
 */

import crypto from 'node:crypto';

import { Injectable, NotFoundException } from '@nestjs/common';

import type {
  CreateEvaluationCaseRequestDTO,
  EvaluationCaseResponseDTO,
  OfflineEvaluationReportResponseDTO,
  RunOfflineEvaluationRequestDTO,
} from '@nexus/contracts';
import {
  type AgentCaseExecutor,
  EvaluationRunner,
  type OfflineEvaluationReport,
  getBaselineIncidentEvaluationCases,
  loadEvaluationDatasetVersion,
} from '@nexus/evaluations';
import type { EvaluationCase } from '@nexus/shared';

import {
  EvaluationsStore,
  type PersistedEvaluationCase,
  type PersistedEvaluationRun,
} from './evaluations.store';

function toCaseResponse(row: PersistedEvaluationCase): EvaluationCaseResponseDTO {
  return {
    id: row.id,
    organizationId: row.organizationId,
    caseKey: row.caseKey,
    workflowId: row.workflowId,
    datasetVersion: row.datasetVersion,
    category: row.category,
    input: { ...row.input },
    expectedOutput: row.expectedOutput,
    expectedTools: [...row.expectedTools],
    riskLevel: row.riskLevel,
    tags: [...row.tags],
    policyExpectation: { ...row.policyExpectation },
    createdAt: row.createdAt.toISOString(),
  };
}

function toReportResponse(run: PersistedEvaluationRun): OfflineEvaluationReportResponseDTO {
  const totalCases = run.results.length;
  const failedCases = run.results.filter((r) => !r.passed);
  const passedCount = totalCases - failedCases.length;
  const averageToolAccuracy =
    totalCases > 0
      ? Number((run.results.reduce((s, r) => s + r.toolAccuracy, 0) / totalCases).toFixed(4))
      : 0;
  const policyComplianceRate =
    totalCases > 0
      ? Number((run.results.filter((r) => r.policyCompliance).length / totalCases).toFixed(4))
      : 0;

  return {
    runId: run.id,
    organizationId: run.organizationId,
    agentVersionId: run.agentVersionId,
    evaluatorMode:
      run.evaluatorMode === 'exact_match' ||
      run.evaluatorMode === 'fuzzy_match' ||
      run.evaluatorMode === 'llm_judge'
        ? run.evaluatorMode
        : 'fuzzy_match',
    status: run.status,
    totalCases,
    passedCount,
    failedCount: failedCases.length,
    passRate: run.passRate,
    averageToolAccuracy,
    policyComplianceRate,
    totalDurationMs: run.totalDurationMs,
    totalCostUsd: run.totalCostUsd,
    regressionDelta: run.regressionDelta,
    previousRunId: run.previousRunId,
    results: [...run.results],
    failedCases,
    startedAt: run.startedAt.toISOString(),
    completedAt: run.completedAt !== null ? run.completedAt.toISOString() : null,
  };
}

@Injectable()
export class EvaluationsService {
  private readonly runner = new EvaluationRunner();

  constructor(private readonly evaluationsStore: EvaluationsStore) {}

  async upsertEvaluationCase(params: {
    readonly organizationId: string;
    readonly userId: string;
    readonly dto: CreateEvaluationCaseRequestDTO;
  }): Promise<EvaluationCaseResponseDTO> {
    const saved = await this.evaluationsStore.upsertEvaluationCaseScoped({
      organizationId: params.organizationId,
      caseKey: params.dto.caseKey ?? `case-${crypto.randomUUID().slice(0, 8)}`,
      workflowId: params.dto.workflowId,
      datasetVersion: params.dto.datasetVersion,
      category: params.dto.category,
      input: params.dto.input,
      expectedOutput: params.dto.expectedOutput,
      expectedTools: params.dto.expectedTools,
      riskLevel: params.dto.riskLevel,
      tags: params.dto.tags,
      policyExpectation: params.dto.policyExpectation,
      createdBy: params.userId,
    });
    return toCaseResponse(saved);
  }

  async listEvaluationCases(params: {
    readonly organizationId: string;
    readonly datasetVersion?: string | undefined;
    readonly category?: string | undefined;
  }): Promise<readonly EvaluationCaseResponseDTO[]> {
    const rows = await this.evaluationsStore.listEvaluationCasesScoped(params);
    return rows.map(toCaseResponse);
  }

  async seedDatasetVersion(params: {
    readonly organizationId: string;
    readonly userId: string;
    readonly version?: string | undefined;
  }): Promise<{ readonly datasetVersion: string; readonly importedCount: number }> {
    const loaded = loadEvaluationDatasetVersion(params.version);
    for (const c of loaded.cases) {
      await this.evaluationsStore.upsertEvaluationCaseScoped({
        organizationId: params.organizationId,
        caseKey: c.id,
        workflowId: c.workflowId,
        datasetVersion: loaded.version,
        category: c.category,
        input: c.input,
        expectedOutput: c.expectedOutput,
        expectedTools: c.expectedTools,
        riskLevel: c.riskLevel,
        tags: c.tags,
        policyExpectation: c.policyCompliance,
        createdBy: params.userId,
      });
    }
    return {
      datasetVersion: loaded.version,
      importedCount: loaded.cases.length,
    };
  }

  async runOfflineEvaluation(params: {
    readonly organizationId: string;
    readonly userId: string;
    readonly dto: RunOfflineEvaluationRequestDTO;
    readonly executor?: AgentCaseExecutor | undefined;
  }): Promise<OfflineEvaluationReportResponseDTO> {
    const persisted = await this.evaluationsStore.listEvaluationCasesScoped({
      organizationId: params.organizationId,
      datasetVersion: params.dto.datasetVersion,
      category: params.dto.category,
    });

    const domainPersisted: EvaluationCase[] = persisted.map((c) => ({
      id: c.caseKey,
      workflowId: c.workflowId,
      input: c.input,
      expectedOutput: c.expectedOutput,
      expectedTools: c.expectedTools,
      riskLevel: c.riskLevel,
      tags: c.tags,
    }));

    let cases: readonly EvaluationCase[] =
      domainPersisted.length > 0
        ? domainPersisted
        : params.dto.includeBaselineSuite
          ? getBaselineIncidentEvaluationCases()
          : [];

    if (params.dto.caseIds !== undefined && params.dto.caseIds.length > 0) {
      const wanted = new Set(params.dto.caseIds);
      cases = cases.filter((c) => wanted.has(c.id));
    }

    let previousRun:
      | {
          readonly id: string;
          readonly passRate: number;
          readonly results: PersistedEvaluationRun['results'];
        }
      | undefined;
    if (params.dto.previousRunId !== undefined) {
      const foundPrev = await this.evaluationsStore.findEvaluationRunByIdScoped(
        params.organizationId,
        params.dto.previousRunId
      );
      if (foundPrev !== undefined) {
        previousRun = foundPrev;
      }
    } else {
      const priorRuns = await this.evaluationsStore.listEvaluationRunsScoped(
        params.organizationId,
        params.dto.agentVersionId
      );
      previousRun = priorRuns[0];
    }

    const report: OfflineEvaluationReport = await this.runner.runSuite({
      cases,
      agentVersionId: params.dto.agentVersionId,
      mode: params.dto.evaluatorMode,
      executor: params.executor,
      previousRun,
    });

    const savedRun = await this.evaluationsStore.insertEvaluationRunScoped({
      id: report.runId,
      organizationId: params.organizationId,
      agentVersionId: report.agentVersionId,
      evaluatorMode: report.evaluatorMode,
      status: 'completed',
      caseIds: cases.map((c) => c.id),
      results: report.results,
      passRate: report.passRate,
      previousRunId: report.regression?.previousRunId ?? null,
      regressionDelta: report.regression?.passRateDelta ?? null,
      totalDurationMs: report.totalDurationMs,
      totalCostUsd: report.totalCostUsd,
      startedAt: report.startedAt,
      completedAt: report.completedAt,
      createdBy: params.userId,
    });

    return toReportResponse(savedRun);
  }

  async getEvaluationRun(
    organizationId: string,
    runId: string
  ): Promise<OfflineEvaluationReportResponseDTO> {
    const run = await this.evaluationsStore.findEvaluationRunByIdScoped(organizationId, runId);
    if (run === undefined) {
      throw new NotFoundException(`Evaluation run "${runId}" not found`);
    }
    return toReportResponse(run);
  }

  async listEvaluationRuns(
    organizationId: string,
    agentVersionId?: string
  ): Promise<readonly OfflineEvaluationReportResponseDTO[]> {
    const runs = await this.evaluationsStore.listEvaluationRunsScoped(
      organizationId,
      agentVersionId
    );
    return runs.map(toReportResponse);
  }
}
