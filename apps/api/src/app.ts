/**
 * @nexus/api - Application Factory & Middleware Configuration
 * Phase 8: NestJS API Project Initialization
 */

import { type INestApplication, Logger, RequestMethod, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { SwaggerModule } from '@nestjs/swagger';

import { AppModule } from './app.module';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor';
import { requestIdMiddleware } from './common/middleware/request-id.middleware';
import { tenantContextMiddleware } from './common/middleware/tenant-context.middleware';
import { traceContextMiddleware } from './common/middleware/trace-context.middleware';
import {
  type ApiEnv,
  getAllowedCorsOrigins,
  isCorsOriginAllowed,
  isVercelPreviewCorsEnabled,
} from './config/env';
import { buildNexusOpenApiDocument } from './openapi';

export function productionOrigins(value?: string): string[] {
  return (value?.split(',') ?? []).map((item) => {
    const raw = item.trim();
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.origin !== raw || raw.includes('*'))
      throw Error('Expected exact HTTPS CORS origin');
    return raw;
  });
}
export interface CreateApiAppOptions {
  readonly corsOrigins?: string | undefined;
  readonly allowVercelPreviews?: boolean | undefined;
  readonly quiet?: boolean | undefined;
}

export const CORS_PREFLIGHT_MAX_AGE_SECONDS = 86400;

/**
 * Apply NEXUS global middleware, pipes, filters, interceptors, CORS, Swagger, and shutdown hooks.
 */
export function configureApiApp(
  app: INestApplication,
  options: CreateApiAppOptions = {}
): INestApplication {
  const httpAdapter = app.getHttpAdapter() as
    { getInstance?: () => { set?: (key: string, value: unknown) => void } } | undefined;
  httpAdapter?.getInstance?.().set?.('trust proxy', 1);

  app.use(requestIdMiddleware);
  app.use(traceContextMiddleware);
  app.use(tenantContextMiddleware);

  const production = process.env['NODE_ENV'] === 'production';
  const allowedOrigins = production
    ? productionOrigins(options.corsOrigins)
    : getAllowedCorsOrigins(options.corsOrigins);
  const allowVercelPreviews =
    options.allowVercelPreviews ??
    isVercelPreviewCorsEnabled(process.env['CORS_ALLOW_VERCEL_PREVIEWS']);

  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (error: Error | null, allow?: boolean) => void
    ): void => {
      callback(
        null,
        production
          ? origin === undefined || allowedOrigins.includes(origin)
          : isCorsOriginAllowed(origin, { allowedOrigins, allowVercelPreviews })
      );
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Request-Id',
      'X-Org-Id',
      'Idempotency-Key',
      'X-Nexus-Signature',
      'X-Nexus-Timestamp',
      'traceparent',
      'tracestate',
    ],
    exposedHeaders: ['X-Request-Id', 'traceparent'],
    maxAge: CORS_PREFLIGHT_MAX_AGE_SECONDS,
  });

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

  app.useGlobalFilters(new GlobalExceptionFilter());
  app.useGlobalInterceptors(new LoggingInterceptor());

  app.setGlobalPrefix('api/v1', {
    exclude: [
      { path: 'health', method: RequestMethod.GET },
      { path: 'health/keepalive', method: RequestMethod.GET },
    ],
  });

  const document = buildNexusOpenApiDocument(app);
  SwaggerModule.setup('api/docs', app, document);
  SwaggerModule.setup('docs', app, document);

  app.enableShutdownHooks();

  return app;
}

/**
 * Instantiate and configure the NestJS API application.
 */
export async function createApiApp(
  env?: Pick<ApiEnv, 'CORS_ORIGINS'> & {
    readonly CORS_ALLOW_VERCEL_PREVIEWS?: string | undefined;
  },
  options: { readonly quiet?: boolean | undefined } = {}
): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule, {
    rawBody: true,
    ...(options.quiet === true ? { logger: false } : {}),
  });

  return configureApiApp(app, {
    corsOrigins: env?.CORS_ORIGINS,
    allowVercelPreviews: isVercelPreviewCorsEnabled(env?.CORS_ALLOW_VERCEL_PREVIEWS),
    quiet: options.quiet,
  });
}

/**
 * Register SIGINT/SIGTERM handlers to gracefully close the NestJS HTTP server and modules.
 */
export function registerApiShutdownHandlers(
  app: INestApplication,
  logger: Pick<Logger, 'log' | 'error'> = new Logger('Shutdown'),
  exitProcess = true
): () => void {
  let closing = false;
  const signals: readonly ('SIGINT' | 'SIGTERM')[] = ['SIGINT', 'SIGTERM'];
  const listeners = new Map<'SIGINT' | 'SIGTERM', () => void>();

  for (const signal of signals) {
    const handler = (): void => {
      if (closing) {
        return;
      }
      closing = true;
      logger.log(`Received ${signal}; shutting down NEXUS API gracefully`);

      void app
        .close()
        .then((): void => {
          if (exitProcess) {
            process.exit(0);
          }
        })
        .catch((error: unknown): void => {
          const message = error instanceof Error ? error.message : String(error);
          logger.error(`Error during graceful shutdown: ${message}`);
          if (exitProcess) {
            process.exit(1);
          }
        });
    };

    listeners.set(signal, handler);
    process.once(signal, handler);
  }

  return (): void => {
    for (const [signal, handler] of listeners.entries()) {
      process.removeListener(signal, handler);
    }
  };
}
