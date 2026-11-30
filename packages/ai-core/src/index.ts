/**
 * @nexus/ai-core - LLM Provider Abstraction
 * Phase 2: Strict TypeScript Configuration
 */

export interface LLMProvider {
  readonly name: string;
  generate(prompt: string): Promise<string>;
}

export class MockLLMProvider implements LLMProvider {
  readonly name = 'mock';

  async generate(prompt: string): Promise<string> {
    return `Response to: ${prompt}`;
  }
}
