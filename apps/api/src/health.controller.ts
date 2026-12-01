/**
 * @nexus/api - Health Controller
 * Phase 9: Returns detailed dependency health statuses validated against @nexus/contracts
 */

import { Controller, Get, Inject } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';

import { HealthResponse, type HealthResponseDTO } from '@nexus/contracts';

import { HealthService } from './health.service';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(@Inject(HealthService) private readonly healthService: HealthService) {}

  @Get()
  @ApiOperation({ summary: 'Check NEXUS API and live dependency health' })
  @ApiOkResponse({ description: 'Detailed dependency health statuses and latency checks' })
  async check(): Promise<HealthResponseDTO> {
    const raw = await this.healthService.getHealth();
    return HealthResponse.parse(raw);
  }
}
