/**
 * @nexus/shared - Lightweight Native RESP2 Redis Client
 * Phase 30: Redis-backed Idempotency Storage with automatic EXPIRE TTL
 */

import net from 'node:net';
import tls from 'node:tls';

export interface RedisClientConfig {
  readonly tls?: boolean;
  readonly ca?: string;
  readonly host: string;
  readonly port: number;
  readonly password?: string | undefined;
  readonly connectTimeoutMs?: number | undefined;
  readonly commandTimeoutMs?: number | undefined;
}

export interface RedisKeyValueClient {
  ping(): Promise<boolean>;
  get(key: string): Promise<string | null>;
  setEx(key: string, ttlSeconds: number, value: string): Promise<void>;
  del(key: string): Promise<number>;
  ttl(key: string): Promise<number>;
  close(): Promise<void>;
}

export const DEFAULT_REDIS_PORT = 6379;
export const DEFAULT_REDIS_TIMEOUT_MS = 2000;

export function getRedisConfigFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env
): RedisClientConfig | undefined {
  const rawUrl = env['REDIS_URL']?.trim();
  if (rawUrl !== undefined && rawUrl.length > 0) {
    const parsed = new URL(rawUrl);
    if (!['redis:', 'rediss:'].includes(parsed.protocol)) throw new Error('Invalid Redis protocol');
    if (
      env['NODE_ENV'] === 'production' &&
      parsed.protocol !== 'rediss:' &&
      !['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
    )
      throw new Error('Remote production Redis requires TLS');
    const parsedPort = parsed.port.length > 0 ? Number(parsed.port) : DEFAULT_REDIS_PORT;
    return {
      host: parsed.hostname || '127.0.0.1',
      ...(parsed.protocol === 'rediss:' ? { tls: true } : {}),
      ...(env['REDIS_TLS_CA_PEM'] === undefined ? {} : { ca: env['REDIS_TLS_CA_PEM'] }),
      port: Number.isFinite(parsedPort) ? parsedPort : DEFAULT_REDIS_PORT,
      password: parsed.password.length > 0 ? decodeURIComponent(parsed.password) : undefined,
      connectTimeoutMs: DEFAULT_REDIS_TIMEOUT_MS,
      commandTimeoutMs: DEFAULT_REDIS_TIMEOUT_MS,
    };
  }

  const rawHost = env['REDIS_HOST']?.trim();
  if (rawHost !== undefined && rawHost.length > 0) {
    if (env['NODE_ENV'] === 'production' && !['localhost', '127.0.0.1', '::1'].includes(rawHost))
      throw new Error('Use REDIS_URL=rediss:// for remote production Redis');
    const rawPort = Number(env['REDIS_PORT'] ?? DEFAULT_REDIS_PORT);
    return {
      host: rawHost,
      port: Number.isFinite(rawPort) ? rawPort : DEFAULT_REDIS_PORT,
      password: env['REDIS_PASSWORD']?.trim(),
      connectTimeoutMs: DEFAULT_REDIS_TIMEOUT_MS,
      commandTimeoutMs: DEFAULT_REDIS_TIMEOUT_MS,
    };
  }

  return undefined;
}

function encodeRespCommand(args: readonly string[]): Buffer {
  const parts: Buffer[] = [Buffer.from(`*${args.length}\r\n`, 'utf8')];
  for (const arg of args) {
    const valueBuf = Buffer.from(arg, 'utf8');
    parts.push(
      Buffer.from(`$${valueBuf.length}\r\n`, 'utf8'),
      valueBuf,
      Buffer.from('\r\n', 'utf8')
    );
  }
  return Buffer.concat(parts);
}

interface ParsedResp {
  readonly value: string | number | null;
  readonly bytesConsumed: number;
}

function tryParseRespReply(buffer: Buffer): ParsedResp | undefined {
  const lineEnd = buffer.indexOf('\r\n');
  if (lineEnd === -1) {
    return undefined;
  }

  const prefix = String.fromCharCode(buffer[0] ?? 0);
  const header = buffer.subarray(1, lineEnd).toString('utf8');

  if (prefix === '+' || prefix === '-') {
    if (prefix === '-') {
      throw new Error(`Redis error reply: ${header}`);
    }
    return { value: header, bytesConsumed: lineEnd + 2 };
  }

  if (prefix === ':') {
    return { value: Number(header), bytesConsumed: lineEnd + 2 };
  }

  if (prefix === '$') {
    const length = Number(header);
    if (length === -1) {
      return { value: null, bytesConsumed: lineEnd + 2 };
    }
    const payloadStart = lineEnd + 2;
    const totalLength = payloadStart + length + 2;
    if (buffer.length < totalLength) {
      return undefined;
    }
    const str = buffer.subarray(payloadStart, payloadStart + length).toString('utf8');
    return { value: str, bytesConsumed: totalLength };
  }

  throw new Error(`Unsupported RESP reply prefix "${prefix}"`);
}

export class TcpRedisClient implements RedisKeyValueClient {
  private readonly connectTimeoutMs: number;
  private readonly commandTimeoutMs: number;

  constructor(private readonly config: RedisClientConfig) {
    this.connectTimeoutMs = config.connectTimeoutMs ?? DEFAULT_REDIS_TIMEOUT_MS;
    this.commandTimeoutMs = config.commandTimeoutMs ?? DEFAULT_REDIS_TIMEOUT_MS;
  }

  private async executeCommand(args: readonly string[]): Promise<string | number | null> {
    return new Promise<string | number | null>((resolve, reject) => {
      const socket =
        this.config.tls === true
          ? tls.connect({
              host: this.config.host,
              port: this.config.port,
              servername: this.config.host,
              rejectUnauthorized: true,
              ...(this.config.ca === undefined ? {} : { ca: this.config.ca }),
            })
          : net.createConnection({
              host: this.config.host,
              port: this.config.port,
            });

      let settled = false;
      let authenticated = this.config.password === undefined || this.config.password.length === 0;
      let recvBuffer = Buffer.alloc(0);

      const finish = (err: Error | null, value?: string | number | null): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        if (err !== null) {
          reject(err);
        } else {
          resolve(value ?? null);
        }
      };

      const timer = setTimeout(() => {
        finish(
          new Error(
            `Redis timeout (${this.commandTimeoutMs}ms) contacting ${this.config.host}:${this.config.port}`
          )
        );
      }, this.connectTimeoutMs + this.commandTimeoutMs);

      socket.on('error', (error) => {
        finish(error);
      });

      socket.on(this.config.tls === true ? 'secureConnect' : 'connect', () => {
        if (!authenticated && this.config.password !== undefined) {
          socket.write(encodeRespCommand(['AUTH', this.config.password]));
          return;
        }
        socket.write(encodeRespCommand(args));
      });

      socket.on('data', (chunk: Buffer) => {
        recvBuffer = Buffer.concat([recvBuffer, chunk]);
        try {
          const parsed = tryParseRespReply(recvBuffer);
          if (parsed === undefined) {
            return;
          }
          recvBuffer = recvBuffer.subarray(parsed.bytesConsumed);
          if (!authenticated) {
            authenticated = true;
            socket.write(encodeRespCommand(args));
            if (recvBuffer.length > 0) {
              const second = tryParseRespReply(recvBuffer);
              if (second !== undefined) {
                finish(null, second.value);
              }
            }
            return;
          }
          finish(null, parsed.value);
        } catch (error: unknown) {
          finish(error instanceof Error ? error : new Error(String(error)));
        }
      });
    });
  }

  async ping(): Promise<boolean> {
    const reply = await this.executeCommand(['PING']);
    return reply === 'PONG';
  }

  async get(key: string): Promise<string | null> {
    const reply = await this.executeCommand(['GET', key]);
    return typeof reply === 'string' ? reply : null;
  }

  async setEx(key: string, ttlSeconds: number, value: string): Promise<void> {
    const boundedTtl = Math.max(1, Math.floor(ttlSeconds));
    await this.executeCommand(['SET', key, value, 'EX', String(boundedTtl)]);
  }

  async del(key: string): Promise<number> {
    const reply = await this.executeCommand(['DEL', key]);
    return typeof reply === 'number' ? reply : 0;
  }

  async ttl(key: string): Promise<number> {
    const reply = await this.executeCommand(['TTL', key]);
    return typeof reply === 'number' ? reply : -2;
  }

  async close(): Promise<void> {
    // Each command opens and cleanly destroys its short-lived socket so no dangling handles leak
  }
}
