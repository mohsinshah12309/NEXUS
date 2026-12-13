/**
 * @nexus/agent-runtime - Parallel Multi-Agent Collaboration Bus & Coordinator
 *
 * Enables specialized agents (triage, investigation, RCA, verification, planning)
 * to execute concurrently via Promise.allSettled, exchange typed structured messages
 * scoped strictly by organizationId + executionId, and converge on consensus.
 */

import crypto from 'node:crypto';

import { z } from 'zod';

import { redactSensitive } from '@nexus/shared';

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
  protocolVersion: z.literal(1),
  correlationId: z.string().min(1),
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
  readonly idempotencyKey?: string | undefined;
  readonly fromAgentId: string;
  readonly toAgentId?: string | undefined;
  readonly type: AgentMessageType;
  readonly round: number;
  readonly subject: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly confidence?: number | undefined;
}

export type AgentTeamMailbox = Pick<
  AgentTeamBus,
  'publish' | 'getMessagesFor' | 'getTranscript'
> & { readonly signal: AbortSignal };

const DEFAULT_MAX_MESSAGES = 200;

export class AgentTeamBus {
  private readonly messages: AgentTeamMessage[] = [];
  private readonly maxMessages: number;
  private closed = false;
  private readonly deduplicated = new Map<
    string,
    { fingerprint: string; message: AgentTeamMessage }
  >();

  constructor(
    readonly organizationId: string,
    readonly executionId: string,
    maxMessages = DEFAULT_MAX_MESSAGES,
    private readonly members?: readonly string[]
  ) {
    if (organizationId.trim().length === 0 || executionId.trim().length === 0) {
      throw new Error('AgentTeamBus requires non-empty organizationId and executionId');
    }
    if (!Number.isInteger(maxMessages) || maxMessages < 1 || maxMessages > 1000)
      throw new Error('Invalid message budget');
    this.maxMessages = maxMessages;
  }

  close(): void {
    this.closed = true;
  }
  mailbox(agentId: string, signal: AbortSignal = new AbortController().signal): AgentTeamMailbox {
    if (this.members !== undefined && !this.members.includes(agentId))
      throw new Error('Unknown agent mailbox');
    return Object.freeze({
      signal,
      publish: (
        input: PublishAgentMessageInput & { readonly organizationId?: string | undefined }
      ): AgentTeamMessage => {
        if (input.fromAgentId !== agentId || signal.aborted)
          throw new Error('Agent message sender denied');
        return this.publish(input);
      },
      getMessagesFor: (recipient: string): readonly AgentTeamMessage[] => {
        if (recipient !== agentId) throw new Error('Mailbox recipient denied');
        return this.getMessagesFor(agentId);
      },
      getTranscript: (): readonly AgentTeamMessage[] =>
        this.getTranscript().filter(
          (message) =>
            message.fromAgentId === agentId ||
            message.toAgentId === agentId ||
            message.toAgentId === '*'
        ),
    });
  }

  publish(
    input: PublishAgentMessageInput & { readonly organizationId?: string | undefined }
  ): AgentTeamMessage {
    if (this.closed) throw new Error('Agent message channel closed');
    if (
      this.members !== undefined &&
      (!this.members.includes(input.fromAgentId) ||
        (input.toAgentId !== undefined &&
          input.toAgentId !== '*' &&
          !this.members.includes(input.toAgentId)))
    )
      throw new Error('Agent message membership denied');
    const serialized = JSON.stringify(input.payload);
    if (Buffer.byteLength(serialized, 'utf8') > 65536)
      throw new Error('Agent message payload exceeds limit');
    const payload = redactSensitive(JSON.parse(serialized) as unknown);
    if (
      input.idempotencyKey !== undefined &&
      (input.idempotencyKey.length < 1 || input.idempotencyKey.length > 128)
    )
      throw new Error('Invalid message idempotency key');
    const dedupKey =
      input.idempotencyKey === undefined
        ? undefined
        : JSON.stringify([input.fromAgentId, input.idempotencyKey]);
    const fingerprint = crypto
      .createHash('sha256')
      .update(
        JSON.stringify([
          input.toAgentId ?? '*',
          input.type,
          input.round,
          input.subject,
          payload,
          input.confidence ?? 0.85,
          input.organizationId ?? this.organizationId,
        ])
      )
      .digest('hex');
    const previous = dedupKey === undefined ? undefined : this.deduplicated.get(dedupKey);
    if (previous !== undefined) {
      if (previous.fingerprint !== fingerprint)
        throw new Error('Agent message idempotency conflict');
      return structuredClone(previous.message);
    }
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
      protocolVersion: 1,
      correlationId: this.executionId,
      executionId: this.executionId,
      organizationId: this.organizationId,
      fromAgentId: input.fromAgentId.trim(),
      toAgentId: (input.toAgentId ?? '*').trim() || '*',
      type: input.type,
      round: input.round,
      subject: input.subject.trim().slice(0, 200),
      payload,
      confidence: input.confidence ?? 0.85,
      timestamp: new Date().toISOString(),
    });

    this.messages.push(parsed);
    if (dedupKey !== undefined) this.deduplicated.set(dedupKey, { fingerprint, message: parsed });
    return structuredClone(parsed);
  }

  getMessagesFor(agentId: string): readonly AgentTeamMessage[] {
    return structuredClone(
      this.messages.filter(
        (msg) => (msg.toAgentId === '*' || msg.toAgentId === agentId) && msg.fromAgentId !== agentId
      )
    );
  }

  getTranscript(): readonly AgentTeamMessage[] {
    return structuredClone(this.messages);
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
  runInitial(context: TContext, bus: AgentTeamMailbox): Promise<TOutput>;
  reviewPeerMessages?(
    context: TContext,
    peerMessages: readonly AgentTeamMessage[],
    bus: AgentTeamMailbox,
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
  readonly timeoutMs?: number | undefined;
}): Promise<ParallelAgentTeamReport<TOutput>> {
  const startedAt = Date.now();
  const maxRounds = params.maxRounds ?? 2,
    timeoutMs = params.timeoutMs ?? 30000;
  if (
    !Number.isInteger(maxRounds) ||
    maxRounds < 1 ||
    maxRounds > 4 ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 60000
  )
    throw new Error('Invalid agent team limits');
  const members = params.workers.map((worker) => worker.agentId);
  if (
    members.length < 1 ||
    members.length > 16 ||
    new Set(members).size !== members.length ||
    members.some((id) => id.trim() !== id || id.length < 1 || id.length > 100)
  )
    throw new Error('Invalid agent team membership');
  const bus = new AgentTeamBus(params.organizationId, params.executionId, 200, members);
  const controller = new AbortController(),
    timer = setTimeout(() => controller.abort(), timeoutMs);
  const within = async <T>(operation: Promise<T>): Promise<T> => {
    let abort: (() => void) | undefined;
    try {
      return await Promise.race([
        operation,
        new Promise<never>((_resolve, reject) => {
          abort = (): void => reject(new Error('Agent team deadline exceeded'));
          controller.signal.addEventListener('abort', abort, { once: true });
          if (controller.signal.aborted) abort();
        }),
      ]);
    } finally {
      if (abort !== undefined) controller.signal.removeEventListener('abort', abort);
    }
  };
  try {
    // Round 1: Parallel fan-out across independent specialist agents
    const settledInitial = await within(
      Promise.allSettled(
        params.workers.map((worker) =>
          Promise.resolve().then(() =>
            worker.runInitial(params.context, bus.mailbox(worker.agentId, controller.signal))
          )
        )
      )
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

      await within(
        Promise.allSettled(
          reviewers.map((worker) => {
            if (typeof worker.reviewPeerMessages !== 'function') {
              return Promise.resolve();
            }
            return worker.reviewPeerMessages(
              params.context,
              bus.getMessagesFor(worker.agentId),
              bus.mailbox(worker.agentId, controller.signal),
              round
            );
          })
        )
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
  } finally {
    clearTimeout(timer);
    controller.abort();
    bus.close();
  }
}
