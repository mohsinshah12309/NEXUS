import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import { z } from 'zod';

export interface OidcLoginState {
  readonly stateHash: string;
  readonly browserHash: string;
  readonly nonceHash: string;
  readonly verifier: string;
  readonly expiresAt: number;
}
export interface OidcStateStore {
  save(state: OidcLoginState): Promise<void>;
  consume(stateHash: string, browserHash: string, now: number): Promise<OidcLoginState | undefined>;
}
export class InMemoryOidcStateStore implements OidcStateStore {
  private readonly states = new Map<string, OidcLoginState>();
  async save(state: OidcLoginState): Promise<void> {
    this.states.set(state.stateHash, state);
  }
  async consume(
    stateHash: string,
    browserHash: string,
    now: number
  ): Promise<OidcLoginState | undefined> {
    const state = this.states.get(stateHash);
    if (state === undefined || state.browserHash !== browserHash || state.expiresAt <= now)
      return undefined;
    this.states.delete(stateHash);
    return state;
  }
}
export interface OidcStateExecutor {
  query<T extends Record<string, unknown>>(sql: string, values?: unknown[]): Promise<{ rows: T[] }>;
}
export class PostgresOidcStateStore implements OidcStateStore {
  private initialized: Promise<void> | undefined;
  constructor(private readonly executor: OidcStateExecutor) {}
  private async initialize(): Promise<void> {
    this.initialized ??= this.executor
      .query(
        `CREATE TABLE IF NOT EXISTS oidc_login_states (state_hash text PRIMARY KEY, browser_hash text NOT NULL, nonce_hash text NOT NULL, verifier text NOT NULL, expires_at bigint NOT NULL)`
      )
      .then(() => undefined)
      .catch((error: unknown) => {
        this.initialized = undefined;
        throw error;
      });
    return this.initialized;
  }
  async save(state: OidcLoginState): Promise<void> {
    await this.initialize();
    await this.executor.query('DELETE FROM oidc_login_states WHERE expires_at <= $1', [Date.now()]);
    await this.executor.query('INSERT INTO oidc_login_states VALUES ($1,$2,$3,$4,$5)', [
      state.stateHash,
      state.browserHash,
      state.nonceHash,
      state.verifier,
      state.expiresAt,
    ]);
  }
  async consume(
    stateHash: string,
    browserHash: string,
    now: number
  ): Promise<OidcLoginState | undefined> {
    await this.initialize();
    const result = await this.executor.query<{
      state_hash: string;
      browser_hash: string;
      nonce_hash: string;
      verifier: string;
      expires_at: string;
    }>(
      'DELETE FROM oidc_login_states WHERE state_hash=$1 AND browser_hash=$2 AND expires_at>$3 RETURNING *',
      [stateHash, browserHash, now]
    );
    const row = result.rows[0];
    return row === undefined
      ? undefined
      : {
          stateHash: row.state_hash,
          browserHash: row.browser_hash,
          nonceHash: row.nonce_hash,
          verifier: row.verifier,
          expiresAt: Number(row.expires_at),
        };
  }
}
const Config = z
  .object({
    issuer: z.string().url(),
    clientId: z.string().min(1),
    clientSecret: z.string().min(1),
    redirectUri: z.string().url(),
    allowedOrigins: z.array(z.string().url()).default([]),
  })
  .strict();
export type OidcConfiguration = z.infer<typeof Config>;
const Metadata = z.object({
  issuer: z.string(),
  authorization_endpoint: z.string().url(),
  token_endpoint: z.string().url(),
  jwks_uri: z.string().url(),
  response_types_supported: z.array(z.string()),
  code_challenge_methods_supported: z.array(z.string()).optional(),
  token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
  authorization_response_iss_parameter_supported: z.boolean().optional(),
});
export interface VerifiedOidcIdentity {
  readonly issuer: string;
  readonly subject: string;
  readonly email?: string;
  readonly emailVerified: boolean;
}
function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
function matchesHash(value: string, expected: string): boolean {
  return timingSafeEqual(Buffer.from(digest(value), 'hex'), Buffer.from(expected, 'hex'));
}

export class OidcCodeClient {
  private readonly config: OidcConfiguration;
  constructor(
    config: OidcConfiguration,
    private readonly states: OidcStateStore,
    private readonly options: {
      allowLocalHttp?: boolean;
      request?: typeof fetch;
      now?: () => number;
    } = {}
  ) {
    this.config = Config.parse(config);
    this.validateUrl(config.issuer, false);
    this.validateUrl(config.redirectUri, false);
  }
  private now(): number {
    return this.options.now?.() ?? Date.now();
  }
  private validateUrl(value: string, providerEndpoint = true): URL {
    const url = new URL(value);
    const local =
      this.options.allowLocalHttp === true &&
      url.protocol === 'http:' &&
      ['127.0.0.1', '[::1]'].includes(url.hostname);
    if (
      (!local && url.protocol !== 'https:') ||
      url.username !== '' ||
      url.password !== '' ||
      url.search !== '' ||
      url.hash !== ''
    )
      throw new Error('OIDC requires trusted HTTPS endpoints');
    const allowed = [
      new URL(this.config.issuer).origin,
      ...this.config.allowedOrigins.map((origin) => new URL(origin).origin),
    ];
    if (providerEndpoint && !allowed.includes(url.origin))
      throw new Error('OIDC endpoint origin is not allowed');
    return url;
  }
  private async json(url: string, init: RequestInit = {}): Promise<unknown> {
    this.validateUrl(url);
    const response = await (this.options.request ?? fetch)(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('OIDC provider unavailable');
    }
    const reader = response.body?.getReader();
    if (reader === undefined) throw new Error('OIDC empty response');
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > 65536) throw new Error('OIDC response too large');
        chunks.push(chunk.value);
      }
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    } finally {
      await reader.cancel();
      reader.releaseLock();
    }
  }
  private async metadata(): Promise<z.infer<typeof Metadata>> {
    const metadata = Metadata.parse(
      await this.json(this.config.issuer.replace(/\/$/, '') + '/.well-known/openid-configuration')
    );
    if (
      metadata.issuer !== this.config.issuer ||
      !metadata.response_types_supported.includes('code') ||
      (metadata.code_challenge_methods_supported !== undefined &&
        !metadata.code_challenge_methods_supported.includes('S256'))
    )
      throw new Error('OIDC discovery mismatch');
    this.validateUrl(metadata.authorization_endpoint);
    this.validateUrl(metadata.token_endpoint);
    this.validateUrl(metadata.jwks_uri);
    return metadata;
  }
  async begin(): Promise<{ authorizationUrl: string; browserBinding: string }> {
    const metadata = await this.metadata();
    const state = randomBytes(32).toString('base64url'),
      nonce = randomBytes(32).toString('base64url'),
      verifier = randomBytes(32).toString('base64url'),
      browserBinding = randomBytes(32).toString('base64url');
    await this.states.save({
      stateHash: digest(
        JSON.stringify([this.config.issuer, this.config.clientId, this.config.redirectUri, state])
      ),
      browserHash: digest(browserBinding),
      nonceHash: digest(nonce),
      verifier,
      expiresAt: this.now() + 300000,
    });
    const url = new URL(metadata.authorization_endpoint);
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: this.config.clientId,
      redirect_uri: this.config.redirectUri,
      scope: 'openid email profile',
      state,
      nonce,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    }).toString();
    return { authorizationUrl: url.toString(), browserBinding };
  }
  async finish(input: {
    state: string;
    code: string;
    browserBinding: string;
    issuer?: string;
  }): Promise<VerifiedOidcIdentity> {
    try {
      if (
        !/^[A-Za-z0-9_-]{43}$/.test(input.state) ||
        !/^[A-Za-z0-9_-]{43}$/.test(input.browserBinding) ||
        input.code.length === 0 ||
        input.code.length > 4096
      )
        throw new Error();
      if (input.issuer !== undefined && input.issuer !== this.config.issuer) throw new Error();
      const state = await this.states.consume(
        digest(
          JSON.stringify([
            this.config.issuer,
            this.config.clientId,
            this.config.redirectUri,
            input.state,
          ])
        ),
        digest(input.browserBinding),
        this.now()
      );
      if (state === undefined) throw new Error();
      const metadata = await this.metadata();
      if (
        metadata.authorization_response_iss_parameter_supported === true &&
        input.issuer !== this.config.issuer
      )
        throw new Error();
      const methods = metadata.token_endpoint_auth_methods_supported ?? ['client_secret_basic'];
      const body = new URLSearchParams({
        grant_type: 'authorization_code',
        code: input.code,
        redirect_uri: this.config.redirectUri,
        code_verifier: state.verifier,
      });
      const headers: Record<string, string> = {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      };
      if (methods.includes('client_secret_basic'))
        headers['Authorization'] =
          'Basic ' +
          Buffer.from(
            `${encodeURIComponent(this.config.clientId)}:${encodeURIComponent(this.config.clientSecret)}`
          ).toString('base64');
      else if (methods.includes('client_secret_post')) {
        body.set('client_id', this.config.clientId);
        body.set('client_secret', this.config.clientSecret);
      } else throw new Error();
      const tokens = z
        .object({ id_token: z.string().min(1), access_token: z.string().optional() })
        .parse(await this.json(metadata.token_endpoint, { method: 'POST', body, headers }));
      const keys = z
        .object({ keys: z.array(z.record(z.unknown())).min(1) })
        .parse(await this.json(metadata.jwks_uri));
      const jose = await import('jose');
      const { payload } = await jose.jwtVerify(tokens.id_token, jose.createLocalJWKSet(keys), {
        issuer: this.config.issuer,
        audience: this.config.clientId,
        algorithms: ['RS256', 'ES256'],
        requiredClaims: ['iss', 'aud', 'sub', 'exp', 'iat', 'nonce'],
        maxTokenAge: '10 minutes',
        clockTolerance: 5,
        currentDate: new Date(this.now()),
      });
      if (
        typeof payload.sub !== 'string' ||
        payload.sub.length === 0 ||
        payload.sub.length > 255 ||
        typeof payload['nonce'] !== 'string' ||
        !matchesHash(payload['nonce'], state.nonceHash)
      )
        throw new Error();
      if (
        (Array.isArray(payload.aud) &&
          payload.aud.length > 1 &&
          payload.azp !== this.config.clientId) ||
        (payload.azp !== undefined && payload.azp !== this.config.clientId)
      )
        throw new Error();
      for (const [claim, value] of [
        ['at_hash', tokens.access_token],
        ['c_hash', input.code],
      ] as const) {
        if (payload[claim] !== undefined) {
          if (
            typeof payload[claim] !== 'string' ||
            value === undefined ||
            payload[claim] !==
              createHash('sha256').update(value).digest().subarray(0, 16).toString('base64url')
          )
            throw new Error();
        }
      }
      return {
        issuer: this.config.issuer,
        subject: payload.sub,
        emailVerified: payload['email_verified'] === true,
        ...(typeof payload['email'] === 'string' ? { email: payload['email'] } : {}),
      };
    } catch {
      throw new Error('OIDC authentication failed');
    }
  }
}
