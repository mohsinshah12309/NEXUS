import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';

import {
  Controller,
  Get,
  Post,
  Inject,
  Headers,
  UnauthorizedException,
  Header,
  ServiceUnavailableException,
} from '@nestjs/common';

import { issueServiceProof } from '@nexus/shared';

import { DatabaseService } from './database/database.service';

// Operator-only loopback exercise. Never forward HTTP body fields into a signed scope.
@Controller('incident-canary')
export class IncidentCanaryController {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}
  private authorize(auth?: string): string {
    const expected = process.env['NEXUS_CANARY_SHA256'] ?? '';
    if (
      auth === undefined ||
      !auth.startsWith('Bearer ') ||
      !/^[a-f0-9]{64}$/.test(expected) ||
      !timingSafeEqual(
        createHash('sha256').update(auth.slice(7)).digest(),
        Buffer.from(expected, 'hex')
      )
    )
      throw new UnauthorizedException();
    return createHash('sha256')
      .update('incident:' + expected)
      .digest('hex');
  }
  @Post()
  async start(
    @Headers('authorization') auth?: string
  ): Promise<{ id: string | null; result?: unknown }> {
    const scope = this.authorize(auth);
    const id = randomUUID();
    const input = {
      executionId: id,
      incidentId: id,
      organizationId: randomUUID(),
      title: 'Synthetic outage',
      description: 'Local loopback only',
      severity: 'high',
      affectedServices: ['fixture'],
    };
    const serviceProof = issueServiceProof(input, {
      ...process.env,
      SERVICE_SIGNING_PRIVATE_KEY_PEM: process.env['SERVICE_SIGNING_PRIVATE_KEY_PEM']?.replace(
        /\\n/g,
        '\n'
      ),
    });
    if (serviceProof === undefined) throw new ServiceUnavailableException();
    const pool = this.database.getClient().pool;
    await pool.query(
      'CREATE SCHEMA IF NOT EXISTS nexus_private; CREATE TABLE IF NOT EXISTS nexus_private.incident_canary(scope text primary key, id uuid unique not null, payload jsonb not null, created_at timestamptz default now(), result jsonb)'
    );
    await pool.query(
      "INSERT INTO nexus_private.incident_canary(scope,id,payload) VALUES ($1,$2,$3) ON CONFLICT(scope) DO UPDATE SET id=excluded.id,payload=excluded.payload,created_at=now(),result=null WHERE incident_canary.created_at < now()-interval '15 minutes'",
      [scope, id, { ...input, serviceProof }]
    );
    return this.status(auth);
  }
  @Get()
  @Header('Cache-Control', 'private, no-store')
  async status(
    @Headers('authorization') auth?: string
  ): Promise<{ id: string | null; result?: unknown }> {
    const scope = this.authorize(auth);
    const exists = await this.database
      .getClient()
      .pool.query<{ present: boolean }>(
        "SELECT to_regclass('nexus_private.incident_canary') IS NOT NULL AS present"
      );
    if (exists.rows[0]?.present !== true) return { id: null };
    const { rows } = await this.database
      .getClient()
      .pool.query<{ id: string; result: unknown }>(
        'SELECT id,result FROM nexus_private.incident_canary WHERE scope=$1',
        [scope]
      );
    return rows[0] ?? { id: null };
  }
}
