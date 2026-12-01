/**
 * @nexus/tool-registry - Tool Registry & Execution
 * Phase 6: Integrated with @nexus/shared domain types
 */

import type { Tool, ToolCall, ToolId, ToolResult } from '@nexus/shared';

export type { Tool, ToolCall, ToolId, ToolResult };

export interface RegisteredTool {
  readonly definition: Tool;
  execute(call: ToolCall): Promise<ToolResult>;
}

export class ToolRegistry {
  private readonly tools: Map<string, RegisteredTool> = new Map();

  register(tool: RegisteredTool): void {
    this.tools.set(tool.definition.id, tool);
  }

  get(id: ToolId | string): RegisteredTool | undefined {
    return this.tools.get(id);
  }

  list(): readonly Tool[] {
    return Array.from(this.tools.values(), (entry) => entry.definition);
  }
}
