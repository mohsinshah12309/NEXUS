/**
 * @nexus/api - Health Controller
 * Phase 8: Documented with @nestjs/swagger and validated with @nexus/contracts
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
  @ApiOperation({ summary: 'Check NEXUS API and dependency health' })
  @ApiOkResponse({ description: 'Service health status and dependency checks' })
  check(): Promise<HealthResponseDTO> {
    const payload = HealthResponse.parse(this.healthService.getHealth());
    return Promise.resolve(payload);
  }
}
