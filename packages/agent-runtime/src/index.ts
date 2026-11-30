/**
 * @nexus/agent-runtime - Agent Execution Engine
 * Phase 2: Strict TypeScript Configuration
 */

export interface AgentRuntime {
  execute(input: unknown): Promise<unknown>;
}

export class BaseAgentRuntime implements AgentRuntime {
  async execute(input: unknown): Promise<unknown> {
    return input;
  }
}
