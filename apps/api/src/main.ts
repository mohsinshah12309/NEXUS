/**
 * @nexus/api - Main Entry Point
 * Phase 2: Strict TypeScript Configuration
 * Demonstrates explicit return types, no `any`, typed contracts.
 */

import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);

  // Global validation pipe using Zod-compatible schemas
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
    })
  );

  // Global prefix
  app.setGlobalPrefix('api/v1');

  const port = process.env.PORT ?? 3000;
  await app.listen(port);

  // eslint-disable-next-line no-console
  console.log(`🚀 NEXUS API running on http://localhost:${port}`);
}

bootstrap().catch((error: Error): void => {
  // eslint-disable-next-line no-console
  console.error('Failed to start NEXUS API:', error.message);
  process.exit(1);
});
