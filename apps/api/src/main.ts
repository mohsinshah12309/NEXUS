/**
 * @nexus/api - Main Entry Point
 * Phase 8: NestJS API Project Initialization
 */

import 'reflect-metadata';
import path from 'node:path';

import { Logger } from '@nestjs/common';
import { config as loadEnv } from 'dotenv';

import { initializeNexusOpenTelemetry } from '@nexus/observability';

import { createApiApp, registerApiShutdownHandlers } from './app';
import { validateEnv } from './config/env';

async function bootstrap(): Promise<void> {
  const logger = new Logger('Bootstrap');

  loadEnv({ path: path.resolve(process.cwd(), '.env') });
  loadEnv({ path: path.resolve(process.cwd(), '../../.env') });

  const env = validateEnv(process.env, logger);
  const telemetry = initializeNexusOpenTelemetry({
    serviceName: env.OTEL_SERVICE_NAME ?? 'nexus-api',
    otlpEndpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
  });
  logger.log(
    `OpenTelemetry initialized (service=${telemetry.serviceName}, tracer=${telemetry.tracerName}, mode=${telemetry.mode})`
  );

  const app = await createApiApp(env);

  registerApiShutdownHandlers(app, logger, true);

  await app.listen(env.PORT);
  logger.log(`NEXUS API listening on http://localhost:${env.PORT}`);
  logger.log(`Swagger UI available at http://localhost:${env.PORT}/docs`);
}

bootstrap().catch((error: unknown): void => {
  const message = error instanceof Error ? error.message : String(error);
  console.error('Failed to start NEXUS API:', message);
  process.exit(1);
});
