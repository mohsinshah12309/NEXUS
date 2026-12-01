/**
 * @nexus/api - Health Controller
 * Phase 7: Response validated against @nexus/contracts HealthResponse
 */

import { Controller, Get, Inject } from '@nestjs/common';

import { HealthResponse, type HealthResponseDTO } from '@nexus/contracts';

import { HealthService } from './health.service';

@Controller('health')
export class HealthController {
  constructor(@Inject(HealthService) private readonly healthService: HealthService) {}

  @Get()
  check(): Promise<HealthResponseDTO> {
    const payload = HealthResponse.parse(this.healthService.getHealth());
    return Promise.resolve(payload);
  }
}
