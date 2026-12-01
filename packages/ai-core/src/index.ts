/**
 * @nexus/ai-core - LLM Provider Abstraction
 * Phase 6: Integrated with @nexus/shared domain types
 */

import type { ModelConfig } from '@nexus/shared';

export interface LLMProvider {
  readonly name: string;
  generate(prompt: string, config?: ModelConfig): Promise<string>;
}

export class MockLLMProvider implements LLMProvider {
  readonly name = 'mock';

  async generate(prompt: string, config?: ModelConfig): Promise<string> {
    const modelLabel = config?.model ?? 'default';
    return `Response (${modelLabel}) to: ${prompt}`;
  }
}
