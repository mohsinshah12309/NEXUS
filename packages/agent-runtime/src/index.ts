/**
 * @nexus/agent-runtime - Agent Execution Engine
 * Phase 6 & Phase 21: Base runtime + TriageAgent exports
 */

import type { AgentId, ExecutionId, ExecutionStatus } from '@nexus/shared';

export * from './utils';
export * from './collaboration';
export * from './triage-agent';
export * from './investigation-agent';
export * from './root-cause-analyzer';
export * from './remediation-planner';
export * from './execution-agent';
export * from './compensation-engine';

export interface AgentRuntimeContext {
  readonly agentId: AgentId;
  readonly executionId: ExecutionId;
  readonly status: ExecutionStatus;
}

export interface AgentRuntime {
  execute(input: unknown, context?: AgentRuntimeContext): Promise<unknown>;
}

export class BaseAgentRuntime implements AgentRuntime {
  async execute(input: unknown, _context?: AgentRuntimeContext): Promise<unknown> {
    return input;
  }
}
