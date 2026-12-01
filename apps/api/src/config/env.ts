/**
 * @nexus/api - Environment Validation
 * Phase 8: NestJS API Project Initialization
 */

import { Logger } from '@nestjs/common';
import { z } from 'zod';

const optionalNonEmpty = z.preprocess(
  (value: unknown): unknown =>
    typeof value === 'string' && value.trim().length === 0 ? undefined : value,
  z.string().min(1).optional()
);

export const ApiEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['error', 'warn', 'info', 'debug']).default('info'),
  CORS_ORIGINS: optionalNonEmpty,
  MONGODB_URI: optionalNonEmpty,
  DATABASE_URL: optionalNonEmpty,
  JWT_SECRET: optionalNonEmpty,
  LLM_PROVIDER: z.preprocess(
    (value: unknown): unknown =>
      typeof value === 'string' && value.trim().length === 0 ? undefined : value,
    z.enum(['ollama', 'groq', 'openai']).optional()
  ),
  TEMPORAL_ADDRESS: optionalNonEmpty,
});

export type ApiEnv = z.infer<typeof ApiEnvSchema>;

export const DEFAULT_CORS_ORIGINS: readonly string[] = [
  'https://nexus.vercel.app',
  'http://localhost:3000',
  'http://localhost:3001',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:3001',
];

const UPCOMING_ENV_KEYS = [
  'MONGODB_URI',
  'DATABASE_URL',
  'JWT_SECRET',
  'LLM_PROVIDER',
  'TEMPORAL_ADDRESS',
] as const;

/**
 * Validate startup environment variables using Zod and warn on unset optional integrations.
 */
export function validateEnv(
  rawEnv: Readonly<Record<string, string | undefined>> = process.env,
  logger: Pick<Logger, 'warn'> = new Logger('EnvValidation')
): ApiEnv {
  const parsed = ApiEnvSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  for (const key of UPCOMING_ENV_KEYS) {
    if (parsed.data[key] === undefined) {
      logger.warn(`Optional environment variable "${key}" is not set yet`);
    }
  }

  return parsed.data;
}

/**
 * Resolve allowed CORS origins from defaults plus optional comma-separated CORS_ORIGINS.
 */
export function getAllowedCorsOrigins(corsOrigins?: string): readonly string[] {
  if (corsOrigins === undefined || corsOrigins.trim().length === 0) {
    return DEFAULT_CORS_ORIGINS;
  }

  const customOrigins = corsOrigins
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  return Array.from(new Set([...DEFAULT_CORS_ORIGINS, ...customOrigins]));
}
