/**
 * @nexus/tool-registry - Tool Registry & Execution
 * Phase 2: Strict TypeScript Configuration
 */

export interface Tool {
  readonly id: string;
  readonly name: string;
  execute(input: unknown): Promise<unknown>;
}

export class ToolRegistry {
  private readonly tools: Map<string, Tool> = new Map();

  register(tool: Tool): void {
    this.tools.set(tool.id, tool);
  }

  get(id: string): Tool | undefined {
    return this.tools.get(id);
  }
}
