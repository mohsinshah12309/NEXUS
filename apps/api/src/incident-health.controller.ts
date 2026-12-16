import { Controller, Get, Header, ServiceUnavailableException } from '@nestjs/common';

import { HealthService } from './health.service';
export interface IncidentHealth {
  status: 'ok' | 'degraded' | 'down';
  checks: Record<string, boolean>;
}
@Controller('health')
export class IncidentHealthController {
  constructor(private readonly health: HealthService) {}
  @Get('incident')
  @Header('Cache-Control', 'no-store')
  async incident(): Promise<IncidentHealth> {
    const probe = async (fn: () => Promise<{ status: string }>): Promise<boolean> => {
      try {
        return (await fn()).status === 'up';
      } catch {
        return false;
      }
    };
    const [postgres, temporal, mongodb, llm] = await Promise.all([
      probe(() => this.health.checkPostgres()),
      probe(() => this.health.checkTemporal()),
      probe(() => this.health.checkMongo()),
      probe(() => this.health.checkLLM()),
    ]);
    const checks = { postgres, temporal, mongodb, llm };
    if (!postgres || !temporal) throw new ServiceUnavailableException({ status: 'down', checks });
    return { status: mongodb && llm ? 'ok' : 'degraded', checks };
  }
}
