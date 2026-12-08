/**
 * @nexus/agent-runtime - Parallel Multi-Agent Collaboration Bus & Coordinator
 *
 * Enables specialized agents (triage, investigation, RCA, verification, planning)
 * to execute concurrently via Promise.allSettled, exchange typed structured messages
 * scoped strictly by organizationId + executionId, and converge on consensus.
 */

import crypto from 'node:crypto';

import { z } from 'zod';

export const AGENT_MESSAGE_TYPES = [
  'finding_share',
  'hypothesis_challenge',
  'plan_proposal',
  'consensus_vote',
  'handoff',
] as const;

export type AgentMessageType = (typeof AGENT_MESSAGE_TYPES)[number];

export const AgentTeamMessageSchema = z.object({
  id: z.string().min(1),
  executionId: z.string().min(1),
  organizationId: z.string().min(1),
  fromAgentId: z.string().min(1),
  toAgentId: z.string().min(1),
  type: z.enum(AGENT_MESSAGE_TYPES),
  round: z.number().int().min(1).max(10),
  subject: z.string().min(1).max(200),
  payload: z.record(z.unknown()),
  confidence: z.number().min(0).max(1),
  timestamp: z.string().min(1),
});

export type AgentTeamMessage = z.infer<typeof AgentTeamMessageSchema>;

export interface PublishAgentMessageInput {
  readonly fromAgentId: string;
  readonly toAgentId?: string | undefined;
  readonly type: AgentMessageType;
  readonly round: number;
  readonly subject: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly confidence?: number | undefined;
}

const DEFAULT_MAX_MESSAGES = 200;

export class AgentTeamBus {
  private readonly messages: AgentTeamMessage[] = [];
  private readonly maxMessages: number;

  constructor(
    readonly organizationId: string,
    readonly executionId: string,
    maxMessages = DEFAULT_MAX_MESSAGES
  ) {
    if (organizationId.trim().length === 0 || executionId.trim().length === 0) {
      throw new Error('AgentTeamBus requires non-empty organizationId and executionId');
    }
    this.maxMessages = Math.max(10, Math.min(maxMessages, 1000));
  }

  publish(
    input: PublishAgentMessageInput & { readonly organizationId?: string | undefined }
  ): AgentTeamMessage {
    if (input.organizationId !== undefined && input.organizationId !== this.organizationId) {
      throw new Error(
        `Cross-tenant agent message rejected: ${input.organizationId} !== ${this.organizationId}`
      );
    }
    if (this.messages.length >= this.maxMessages) {
      throw new Error(
        `AgentTeamBus message budget (${this.maxMessages}) exhausted for ${this.executionId}`
      );
    }

    const parsed = AgentTeamMessageSchema.parse({
      id: crypto.randomUUID(),
      executionId: this.executionId,
      organizationId: this.organizationId,
      fromAgentId: input.fromAgentId.trim(),
      toAgentId: (input.toAgentId ?? '*').trim() || '*',
      type: input.type,
      round: input.round,
      subject: input.subject.trim().slice(0, 200),
      payload: input.payload,
      confidence: input.confidence ?? 0.85,
      timestamp: new Date().toISOString(),
    });

    this.messages.push(parsed);
    return parsed;
  }

  getMessagesFor(agentId: string): readonly AgentTeamMessage[] {
    return this.messages.filter(
      (msg) => (msg.toAgentId === '*' || msg.toAgentId === agentId) && msg.fromAgentId !== agentId
    );
  }

  getTranscript(): readonly AgentTeamMessage[] {
    return [...this.messages];
  }

  summarizeConsensus(): {
    readonly messageCount: number;
    readonly averageConfidence: number;
    readonly challengeCount: number;
    readonly agreementCount: number;
    readonly consensusReached: boolean;
  } {
    const count = this.messages.length;
    if (count === 0) {
      return {
        messageCount: 0,
        averageConfidence: 0,
        challengeCount: 0,
        agreementCount: 0,
        consensusReached: false,
      };
    }

    const totalConfidence = this.messages.reduce((sum, msg) => sum + msg.confidence, 0);
    const challengeCount = this.messages.filter((m) => m.type === 'hypothesis_challenge').length;
    const agreementCount = this.messages.filter(
      (m) => m.type === 'consensus_vote' || m.type === 'plan_proposal'
    ).length;
    const averageConfidence = Number((totalConfidence / count).toFixed(4));

    return {
      messageCount: count,
      averageConfidence,
      challengeCount,
      agreementCount,
      consensusReached: averageConfidence >= 0.7 && (agreementCount > 0 || challengeCount === 0),
    };
  }
}

export interface ParallelAgentWorker<TContext, TOutput = unknown> {
  readonly agentId: string;
  readonly role: string;
  runInitial(context: TContext, bus: AgentTeamBus): Promise<TOutput>;
  reviewPeerMessages?(
    context: TContext,
    peerMessages: readonly AgentTeamMessage[],
    bus: AgentTeamBus,
    round: number
  ): Promise<void>;
}

export interface AgentWorkerOutcome<TOutput = unknown> {
  readonly agentId: string;
  readonly role: string;
  readonly status: 'fulfilled' | 'rejected';
  readonly output?: TOutput | undefined;
  readonly error?: string | undefined;
}

export interface ParallelAgentTeamReport<TOutput = unknown> {
  readonly executionId: string;
  readonly organizationId: string;
  readonly durationMs: number;
  readonly roundsExecuted: number;
  readonly outcomes: readonly AgentWorkerOutcome<TOutput>[];
  readonly transcript: readonly AgentTeamMessage[];
  readonly consensus: ReturnType<AgentTeamBus['summarizeConsensus']>;
}

export async function runParallelAgentTeam<TContext, TOutput = unknown>(params: {
  readonly organizationId: string;
  readonly executionId: string;
  readonly context: TContext;
  readonly workers: readonly ParallelAgentWorker<TContext, TOutput>[];
  readonly maxRounds?: number | undefined;
}): Promise<ParallelAgentTeamReport<TOutput>> {
  const startedAt = Date.now();
  const maxRounds = Math.min(Math.max(1, params.maxRounds ?? 2), 4);
  const bus = new AgentTeamBus(params.organizationId, params.executionId);

  // Round 1: Parallel fan-out across independent specialist agents
  const settledInitial = await Promise.allSettled(
    params.workers.map((worker) => worker.runInitial(params.context, bus))
  );

  const outcomes: AgentWorkerOutcome<TOutput>[] = settledInitial.map((settled, idx) => {
    const worker = params.workers[idx];
    if (worker === undefined) {
      throw new Error(`Missing worker entry at index ${idx}`);
    }
    if (settled.status === 'fulfilled') {
      return {
        agentId: worker.agentId,
        role: worker.role,
        status: 'fulfilled',
        output: settled.value,
      };
    }
    return {
      agentId: worker.agentId,
      role: worker.role,
      status: 'rejected',
      error: settled.reason instanceof Error ? settled.reason.message : String(settled.reason),
    };
  });

  // Rounds 2..N: Bounded peer cross-examination & consensus votes
  let roundsExecuted = 1;
  for (let round = 2; round <= maxRounds; round += 1) {
    const reviewers = params.workers.filter(
      (worker, idx) =>
        outcomes[idx]?.status === 'fulfilled' && typeof worker.reviewPeerMessages === 'function'
    );
    if (reviewers.length === 0) break;

    await Promise.allSettled(
      reviewers.map((worker) => {
        if (typeof worker.reviewPeerMessages !== 'function') {
          return Promise.resolve();
        }
        return worker.reviewPeerMessages(
          params.context,
          bus.getMessagesFor(worker.agentId),
          bus,
          round
        );
      })
    );
    roundsExecuted = round;
  }

  return {
    executionId: params.executionId,
    organizationId: params.organizationId,
    durationMs: Math.max(0, Date.now() - startedAt),
    roundsExecuted,
    outcomes,
    transcript: bus.getTranscript(),
    consensus: bus.summarizeConsensus(),
  };
}
