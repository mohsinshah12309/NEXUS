/**
 * @nexus/agent-runtime - Agent Execution Engine
 * Phase 6: Integrated with @nexus/shared domain types
 */

import type { AgentId, ExecutionId, ExecutionStatus } from '@nexus/shared';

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
