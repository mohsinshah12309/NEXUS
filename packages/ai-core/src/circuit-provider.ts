import {
  CircuitBreaker,
  CircuitOpenError,
  type CircuitOptions,
  type CircuitSnapshot,
} from '@nexus/shared';

import { LLMGatewayError, type LLMStreamEvent } from './streaming';

import type { LLMProvider, LLMCompletionRequest, LLMCompletionResponse } from './index';
export class CircuitBreakingProvider implements LLMProvider {
  readonly name: string;
  private readonly circuit: CircuitBreaker;
  constructor(
    private readonly provider: LLMProvider,
    options: CircuitOptions = {}
  ) {
    this.name = provider.name;
    this.circuit = new CircuitBreaker(options);
  }
  snapshot(): CircuitSnapshot {
    return this.circuit.snapshot();
  }
  private isFailure(error: unknown): boolean {
    return error instanceof LLMGatewayError && error.retryable;
  }
  async complete(request: LLMCompletionRequest): Promise<LLMCompletionResponse> {
    try {
      return await this.circuit.run(
        async () => {
          if (this.provider.complete === undefined)
            throw new LLMGatewayError('invalid_response', false);
          return this.provider.complete(request);
        },
        (error) => this.isFailure(error)
      );
    } catch (error) {
      if (error instanceof CircuitOpenError) throw new LLMGatewayError('unavailable', true);
      throw error;
    }
  }
  async generate(prompt: string, config?: Parameters<LLMProvider['generate']>[1]): Promise<string> {
    return (await this.complete({ prompt, config })).content;
  }
  async *stream(request: LLMCompletionRequest): AsyncGenerator<LLMStreamEvent> {
    try {
      yield* this.circuit.stream(
        () => {
          if (this.provider.stream === undefined)
            throw new LLMGatewayError('invalid_response', false);
          return this.provider.stream(request);
        },
        (error) => this.isFailure(error)
      );
    } catch (error) {
      if (error instanceof CircuitOpenError) throw new LLMGatewayError('unavailable', true);
      throw error;
    }
  }
}
