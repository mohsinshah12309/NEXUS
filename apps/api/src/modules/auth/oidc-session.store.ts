import type { OidcStateExecutor } from './oidc-code.client';

export interface OidcSession {
  tokenHash: string;
  issuer: string;
  subject: string;
  userId: string;
  organizationId: string;
  expiresAt: number;
}
export interface OidcSessionStore {
  save(session: OidcSession): Promise<void>;
  find(tokenHash: string, now: number): Promise<OidcSession | undefined>;
  revoke(tokenHash: string): Promise<void>;
}
export class InMemoryOidcSessionStore implements OidcSessionStore {
  readonly records = new Map<string, OidcSession>();
  async save(session: OidcSession): Promise<void> {
    this.records.set(session.tokenHash, session);
  }
  async find(hash: string, now: number): Promise<OidcSession | undefined> {
    const session = this.records.get(hash);
    return session !== undefined && session.expiresAt > now ? session : undefined;
  }
  async revoke(hash: string): Promise<void> {
    this.records.delete(hash);
  }
}
export class PostgresOidcSessionStore implements OidcSessionStore {
  private initialized: Promise<void> | undefined;
  constructor(private readonly executor: OidcStateExecutor) {}
  private async initialize(): Promise<void> {
    this.initialized ??= this.executor
      .query(
        `CREATE TABLE IF NOT EXISTS oidc_browser_sessions (
      token_hash text PRIMARY KEY, issuer text NOT NULL, subject text NOT NULL,
      user_id uuid NOT NULL, organization_id uuid NOT NULL, expires_at bigint NOT NULL
    )`
      )
      .then(() => undefined)
      .catch((error: unknown) => {
        this.initialized = undefined;
        throw error;
      });
    return this.initialized;
  }
  async save(session: OidcSession): Promise<void> {
    await this.initialize();
    await this.executor.query('DELETE FROM oidc_browser_sessions WHERE expires_at <= $1', [
      Date.now(),
    ]);
    await this.executor.query('INSERT INTO oidc_browser_sessions VALUES ($1,$2,$3,$4,$5,$6)', [
      session.tokenHash,
      session.issuer,
      session.subject,
      session.userId,
      session.organizationId,
      session.expiresAt,
    ]);
  }
  async find(hash: string, now: number): Promise<OidcSession | undefined> {
    await this.initialize();
    const { rows } = await this.executor.query<{
      token_hash: string;
      issuer: string;
      subject: string;
      user_id: string;
      organization_id: string;
      expires_at: string;
    }>('SELECT * FROM oidc_browser_sessions WHERE token_hash=$1 AND expires_at>$2', [hash, now]);
    const row = rows[0];
    return row === undefined
      ? undefined
      : {
          tokenHash: row.token_hash,
          issuer: row.issuer,
          subject: row.subject,
          userId: row.user_id,
          organizationId: row.organization_id,
          expiresAt: Number(row.expires_at),
        };
  }
  async revoke(hash: string): Promise<void> {
    await this.initialize();
    await this.executor.query('DELETE FROM oidc_browser_sessions WHERE token_hash=$1', [hash]);
  }
}
