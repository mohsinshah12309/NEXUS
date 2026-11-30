/**
 * @nexus/api - Health Controller
 * Phase 2: Strict TypeScript Configuration
 * Demonstrates explicit return types, dependency injection, typed responses.
 */

import { Controller, Get, Inject } from '@nestjs/common';

import type { HealthResponseDTO } from '@nexus/contracts';

import { HealthService } from './health.service';

@Controller('health')
export class HealthController {
  constructor(@Inject(HealthService) private readonly healthService: HealthService) {}

  @Get()
  check(): Promise<HealthResponseDTO> {
    return Promise.resolve(this.healthService.getHealth());
  }
}
