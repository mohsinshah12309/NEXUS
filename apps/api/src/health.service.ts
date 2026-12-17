/**
 * @nexus/api - Health Service
 * Phase 9: Health Check & Environment Validation
 *
 * Performs concurrent live checks against MongoDB, PostgreSQL, Temporal, and the configured LLM provider.
 */

import net from 'node:net';

import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';

import type { HealthResponseDTO } from '@nexus/contracts';
import {
  type DependencyHealth,
  type PostgresClientHandle,
  connectMongo,
  createPostgresClient,
  disconnectMongo,
  disconnectPostgres,
  getMongoConfigFromEnv,
  getMongoConnectionState,
  getPostgresConfigFromEnv,
  maskMongoUri,
  maskPostgresUri,
  pingMongo,
  pingPostgres,
} from '@nexus/shared';

export interface HealthProbes {
  checkMongo(): Promise<DependencyHealth>;
  checkPostgres(): Promise<DependencyHealth>;
  checkTemporal(): Promise<DependencyHealth>;
  checkLLM(): Promise<DependencyHealth>;
  checkWorker(): Promise<DependencyHealth>;
}

const DEFAULT_PROBE_TIMEOUT_MS = 2500;
const DEFAULT_OLLAMA_BASE_URL = 'http://localhost:11434';
export const DEFAULT_KEEPALIVE_INTERVAL_MS = 600_000;
export const MIN_KEEPALIVE_INTERVAL_MS = 1_000;
export const WORKER_HEARTBEAT_TTL_MS = 60_000;

export interface KeepaliveResponse {
  readonly status: 'alive';
  readonly uptimeSeconds: number;
  readonly timestamp: string;
}

function parseHttpUrl(rawUrl: string | undefined): string | null {
  if (rawUrl === undefined || rawUrl.trim().length === 0) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Parse host and port from TEMPORAL_ADDRESS (e.g., "localhost:7233").
 */
export function parseHostPort(address: string): { readonly host: string; readonly port: number } {
  const trimmed = address.trim();
  const lastColon = trimmed.lastIndexOf(':');
  if (lastColon <= 0 || lastColon === trimmed.length - 1) {
    throw new Error(`Invalid host:port address "${trimmed}"`);
  }

  const host = trimmed.slice(0, lastColon).replace(/^\[|\]$/g, '');
  const port = Number.parseInt(trimmed.slice(lastColon + 1), 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid port in address "${trimmed}"`);
  }

  return { host, port };
}

/**
 * Check TCP reachability for a host:port within a bounded timeout.
 */
export function checkTcpReachability(
  host: string,
  port: number,
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS
): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;

    const finish = (reachable: boolean): void => {
      if (settled) {
        return;
      }
      settled = true;
      socket.removeAllListeners();
      socket.destroy();
      resolve(reachable);
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

@Injectable()
export class HealthService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(HealthService.name);
  private pgClient: PostgresClientHandle | undefined;
  private ownedMongoConnection = false;
  private keepaliveTimer: NodeJS.Timeout | undefined;

  onModuleInit(): void {
    this.startKeepaliveTimer(process.env);
  }

  async onModuleDestroy(): Promise<void> {
    this.stopKeepaliveTimer();

    if (this.pgClient !== undefined) {
      await disconnectPostgres(this.pgClient.pool).catch(() => undefined);
      this.pgClient = undefined;
    }

    if (this.ownedMongoConnection && getMongoConnectionState() !== 'disconnected') {
      await disconnectMongo().catch(() => undefined);
      this.ownedMongoConnection = false;
    }
  }

  getKeepalive(): KeepaliveResponse {
    return {
      status: 'alive',
      uptimeSeconds: Math.max(0, Math.round(process.uptime())),
      timestamp: new Date().toISOString(),
    };
  }

  isKeepaliveTimerActive(): boolean {
    return this.keepaliveTimer !== undefined;
  }

  startKeepaliveTimer(
    env: Readonly<Record<string, string | undefined>> = process.env,
    fetchImpl: typeof fetch = fetch
  ): boolean {
    this.stopKeepaliveTimer();

    const targetUrl = parseHttpUrl(env['KEEPALIVE_PING_URL']);
    if (targetUrl === null) {
      return false;
    }

    const parsedInterval = Number(env['KEEPALIVE_INTERVAL_MS']);
    const intervalMs =
      Number.isFinite(parsedInterval) && parsedInterval >= MIN_KEEPALIVE_INTERVAL_MS
        ? Math.floor(parsedInterval)
        : DEFAULT_KEEPALIVE_INTERVAL_MS;

    const timer = setInterval(() => {
      void this.pingKeepaliveTarget(targetUrl, fetchImpl);
    }, intervalMs);
    timer.unref();
    this.keepaliveTimer = timer;
    this.logger.log(`Self keep-alive timer started (intervalMs=${intervalMs})`);
    return true;
  }

  stopKeepaliveTimer(): void {
    if (this.keepaliveTimer !== undefined) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = undefined;
    }
  }

  async pingKeepaliveTarget(url: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        signal: AbortSignal.timeout(DEFAULT_PROBE_TIMEOUT_MS),
      });
      if (!response.ok) {
        this.logger.warn(`Keep-alive ping to ${url} returned HTTP ${response.status}`);
        return false;
      }
      return true;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Keep-alive ping to ${url} failed: ${message}`);
      return false;
    }
  }

  async getHealth(
    env: Readonly<Record<string, string | undefined>> = process.env,
    customProbes?: Partial<HealthProbes>
  ): Promise<HealthResponseDTO> {
    const [mongodb, postgres, temporal, llm, worker] = await Promise.all([
      customProbes?.checkMongo ? customProbes.checkMongo() : this.checkMongo(env),
      customProbes?.checkPostgres ? customProbes.checkPostgres() : this.checkPostgres(env),
      customProbes?.checkTemporal ? customProbes.checkTemporal() : this.checkTemporal(env),
      customProbes?.checkLLM ? customProbes.checkLLM() : this.checkLLM(env),
      customProbes?.checkWorker ? customProbes.checkWorker() : this.checkWorker(env),
    ]);

    const checks: Record<string, boolean> = {
      mongodb: mongodb.status === 'up',
      postgres: postgres.status === 'up',
      database: mongodb.status === 'up' && postgres.status === 'up',
      temporal: temporal.status === 'up',
      llm: llm.status === 'up',
      worker: worker.status === 'up',
    };

    const dependencies: Record<string, DependencyHealth> = {
      mongodb,
      postgres,
      temporal,
      llm,
      worker,
    };

    const allUp =
      mongodb.status === 'up' &&
      postgres.status === 'up' &&
      temporal.status === 'up' &&
      llm.status === 'up' &&
      worker.status === 'up';
    const bothDatabasesDown = mongodb.status === 'down' && postgres.status === 'down';

    const status: HealthResponseDTO['status'] = allUp
      ? 'ok'
      : bothDatabasesDown
        ? 'down'
        : 'degraded';

    return {
      status,
      service: 'nexus-api',
      timestamp: new Date().toISOString(),
      checks,
      dependencies,
    };
  }

  async checkWorker(
    env: Readonly<Record<string, string | undefined>> = process.env
  ): Promise<DependencyHealth> {
    const rawUri = env['DATABASE_URL']?.trim() ?? '';
    if (rawUri.length === 0) {
      return {
        status: 'unconfigured',
        latencyMs: 0,
        message: 'DATABASE_URL is not configured for worker heartbeat monitoring',
      };
    }

    const startedAt = Date.now();
    try {
      if (this.pgClient === undefined || this.pgClient.pool.ended) {
        const config = getPostgresConfigFromEnv(env, 'relational');
        this.pgClient = createPostgresClient({
          ...config,
          maxConnections: 2,
          minConnections: 0,
          connectionTimeoutMillis: DEFAULT_PROBE_TIMEOUT_MS,
        });
      }

      const result = await this.pgClient.pool.query<{
        readonly worker_id: string;
        readonly task_queue: string;
        readonly last_heartbeat_at: Date | string;
      }>(
        `SELECT worker_id, task_queue, last_heartbeat_at
         FROM worker_heartbeats
         WHERE status = 'running'
         ORDER BY last_heartbeat_at DESC
         LIMIT 1`
      );
      const latencyMs = Date.now() - startedAt;
      const latest = result.rows[0];
      if (latest === undefined) {
        return {
          status: 'down',
          latencyMs,
          message: 'No active Temporal worker heartbeat recorded',
        };
      }

      const ageMs = Date.now() - new Date(latest.last_heartbeat_at).getTime();
      if (ageMs <= WORKER_HEARTBEAT_TTL_MS) {
        return {
          status: 'up',
          latencyMs,
          message: `Worker ${latest.worker_id} active on ${latest.task_queue}`,
        };
      }

      return {
        status: 'down',
        latencyMs,
        message: `Last worker heartbeat was ${Math.max(1, Math.round(ageMs / 1000))}s ago (>60s TTL)`,
      };
    } catch (error: unknown) {
      const latencyMs = Date.now() - startedAt;
      const pgCode =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code)
          : '';
      if (pgCode === '42P01') {
        return {
          status: 'down',
          latencyMs,
          message: 'Worker heartbeat table not initialized yet (worker offline)',
        };
      }
      const message = error instanceof Error ? error.message : String(error);
      return {
        status: 'down',
        latencyMs,
        message: `Worker heartbeat probe failed: ${message}`,
      };
    }
  }

  async checkMongo(
    env: Readonly<Record<string, string | undefined>> = process.env
  ): Promise<DependencyHealth> {
    const rawUri = env['MONGODB_URI']?.trim() ?? '';
    if (rawUri.length === 0) {
      return {
        status: 'unconfigured',
        latencyMs: 0,
        message: 'MONGODB_URI is not configured',
      };
    }

    const startedAt = Date.now();
    try {
      const state = getMongoConnectionState();
      let conn;
      if (state === 'connected') {
        conn = await connectMongo(getMongoConfigFromEnv(env));
      } else {
        const config = getMongoConfigFromEnv(env);
        conn = await connectMongo({
          ...config,
          serverSelectionTimeoutMS: DEFAULT_PROBE_TIMEOUT_MS,
        });
        this.ownedMongoConnection = true;
      }

      const ok = await pingMongo(conn);
      const latencyMs = Date.now() - startedAt;
      if (!ok) {
        return {
          status: 'down',
          latencyMs,
          message: `MongoDB ping failed (${maskMongoUri(rawUri)})`,
        };
      }

      return {
        status: 'up',
        latencyMs,
        message: 'MongoDB connected',
      };
    } catch (error) {
      const latencyMs = Date.now() - startedAt;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`MongoDB health check failed: ${message}`);
      return {
        status: 'down',
        latencyMs,
        message: `MongoDB unreachable (${maskMongoUri(rawUri)})`,
      };
    }
  }

  async checkPostgres(
    env: Readonly<Record<string, string | undefined>> = process.env
  ): Promise<DependencyHealth> {
    const rawUri = env['DATABASE_URL']?.trim() ?? '';
    if (rawUri.length === 0) {
      return {
        status: 'unconfigured',
        latencyMs: 0,
        message: 'DATABASE_URL is not configured',
      };
    }

    const startedAt = Date.now();
    try {
      if (this.pgClient === undefined || this.pgClient.pool.ended) {
        const config = getPostgresConfigFromEnv(env, 'relational');
        this.pgClient = createPostgresClient({
          ...config,
          maxConnections: 2,
          minConnections: 0,
          connectionTimeoutMillis: DEFAULT_PROBE_TIMEOUT_MS,
        });
      }

      const ok = await pingPostgres(this.pgClient.pool);
      const latencyMs = Date.now() - startedAt;
      if (!ok) {
        return {
          status: 'down',
          latencyMs,
          message: `PostgreSQL ping failed (${maskPostgresUri(rawUri)})`,
        };
      }

      return {
        status: 'up',
        latencyMs,
        message: 'PostgreSQL connected',
      };
    } catch (error) {
      const latencyMs = Date.now() - startedAt;
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`PostgreSQL health check failed: ${message}`);
      return {
        status: 'down',
        latencyMs,
        message: `PostgreSQL unreachable (${maskPostgresUri(rawUri)})`,
      };
    }
  }

  async checkTemporal(
    env: Readonly<Record<string, string | undefined>> = process.env
  ): Promise<DependencyHealth> {
    const address = env['TEMPORAL_ADDRESS']?.trim() ?? '';
    if (address.length === 0) {
      return {
        status: 'unconfigured',
        latencyMs: 0,
        message: 'TEMPORAL_ADDRESS is not configured',
      };
    }

    const startedAt = Date.now();
    try {
      const { host, port } = parseHostPort(address);
      const reachable = await checkTcpReachability(host, port, DEFAULT_PROBE_TIMEOUT_MS);
      const latencyMs = Date.now() - startedAt;

      return reachable
        ? {
            status: 'up',
            latencyMs,
            message: `Temporal reachable at ${host}:${port}`,
          }
        : {
            status: 'down',
            latencyMs,
            message: `Temporal unreachable at ${host}:${port}`,
          };
    } catch (error) {
      const latencyMs = Date.now() - startedAt;
      const message = error instanceof Error ? error.message : String(error);
      return {
        status: 'down',
        latencyMs,
        message,
      };
    }
  }

  async checkLLM(
    env: Readonly<Record<string, string | undefined>> = process.env
  ): Promise<DependencyHealth> {
    const provider = env['LLM_PROVIDER']?.trim().toLowerCase() ?? '';
    if (provider.length === 0) {
      return {
        status: 'unconfigured',
        latencyMs: 0,
        message: 'LLM_PROVIDER is not configured',
      };
    }

    const startedAt = Date.now();

    if (provider === 'ollama') {
      const baseUrl = (env['OLLAMA_BASE_URL']?.trim() ?? DEFAULT_OLLAMA_BASE_URL).replace(
        /\/+$/,
        ''
      );
      try {
        const res = await fetch(`${baseUrl}/api/tags`, {
          signal: AbortSignal.timeout(DEFAULT_PROBE_TIMEOUT_MS),
        });
        const latencyMs = Date.now() - startedAt;
        if (!res.ok) {
          return {
            status: 'down',
            latencyMs,
            message: `Ollama returned HTTP ${res.status}`,
          };
        }

        const body = (await res.json()) as { models?: unknown[] };
        const count = Array.isArray(body.models) ? body.models.length : 0;
        return {
          status: 'up',
          latencyMs,
          message: `Ollama reachable (${count} models)`,
        };
      } catch (error) {
        const latencyMs = Date.now() - startedAt;
        const message = error instanceof Error ? error.message : String(error);
        return {
          status: 'down',
          latencyMs,
          message: `Ollama unreachable at ${baseUrl}: ${message}`,
        };
      }
    }

    if (provider === 'groq' || provider === 'openai' || provider === 'openrouter') {
      return this.probeOpenAICompatibleProvider(provider, env, startedAt);
    }

    return {
      status: 'unconfigured',
      latencyMs: Date.now() - startedAt,
      message: `Unsupported LLM_PROVIDER "${provider}"`,
    };
  }

  private async probeOpenAICompatibleProvider(
    provider: 'groq' | 'openai' | 'openrouter',
    env: Readonly<Record<string, string | undefined>>,
    startedAt: number
  ): Promise<DependencyHealth> {
    const configByProvider: Readonly<
      Record<
        'groq' | 'openai' | 'openrouter',
        { readonly keyEnv: string; readonly modelsUrl: string; readonly label: string }
      >
    > = {
      groq: {
        keyEnv: 'GROQ_API_KEY',
        modelsUrl: 'https://api.groq.com/openai/v1/models',
        label: 'Groq API',
      },
      openai: {
        keyEnv: 'OPENAI_API_KEY',
        modelsUrl: 'https://api.openai.com/v1/models',
        label: 'OpenAI API',
      },
      openrouter: {
        keyEnv: 'OPENROUTER_API_KEY',
        modelsUrl: 'https://openrouter.ai/api/v1/models',
        label: 'OpenRouter API',
      },
    };

    const meta = configByProvider[provider];
    const apiKey = env[meta.keyEnv]?.trim() ?? '';
    if (apiKey.length === 0) {
      return {
        status: 'unconfigured',
        latencyMs: 0,
        message: `${meta.keyEnv} is not configured`,
      };
    }

    try {
      const res = await fetch(meta.modelsUrl, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(DEFAULT_PROBE_TIMEOUT_MS),
      });
      const latencyMs = Date.now() - startedAt;
      return res.ok
        ? { status: 'up', latencyMs, message: `${meta.label} reachable` }
        : { status: 'down', latencyMs, message: `${meta.label} returned HTTP ${res.status}` };
    } catch (error) {
      const latencyMs = Date.now() - startedAt;
      const message = error instanceof Error ? error.message : String(error);
      return { status: 'down', latencyMs, message: `${meta.label} unreachable: ${message}` };
    }
  }
}
