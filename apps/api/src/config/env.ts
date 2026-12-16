/**
 * @nexus/api - Environment Validation
 * Phase 9: Health Check & Environment Validation
 *
 * Enforces required configuration at startup and logs warnings for unset optional vars.
 */

import { Logger } from '@nestjs/common';
import { z } from 'zod';

const emptyToUndefined = (value: unknown): unknown =>
  typeof value === 'string' && value.trim().length === 0 ? undefined : value;

const requiredNonEmpty = (name: string): z.ZodType<string, z.ZodTypeDef, unknown> =>
  z.preprocess(
    emptyToUndefined,
    z
      .string({ required_error: `${name} is required` })
      .trim()
      .min(1, `${name} is required`)
  );

const optionalNonEmpty = z.preprocess(emptyToUndefined, z.string().trim().min(1).optional());

export const ApiEnvSchema = z.object({
  MONGODB_URI: requiredNonEmpty('MONGODB_URI'),
  DATABASE_URL: requiredNonEmpty('DATABASE_URL'),
  JWT_SECRET: requiredNonEmpty('JWT_SECRET'),
  LLM_PROVIDER: z.preprocess(
    emptyToUndefined,
    z.enum(['ollama', 'groq', 'openai', 'openrouter'], {
      required_error: 'LLM_PROVIDER is required (ollama, groq, openai, or openrouter)',
    })
  ),
  TEMPORAL_ADDRESS: requiredNonEmpty('TEMPORAL_ADDRESS'),

  NODE_ENV: z
    .preprocess(emptyToUndefined, z.enum(['development', 'test', 'production']).optional())
    .default('development'),
  PORT: z
    .preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(65535).optional())
    .default(3000),
  LOG_LEVEL: z
    .preprocess(emptyToUndefined, z.enum(['error', 'warn', 'info', 'debug']).optional())
    .default('info'),

  CORS_ORIGINS: optionalNonEmpty,
  CORS_ALLOW_VERCEL_PREVIEWS: optionalNonEmpty,
  KEEPALIVE_PING_URL: optionalNonEmpty,
  KEEPALIVE_INTERVAL_MS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1000).optional()
  ),
  APPROVAL_WEBHOOK_URL: optionalNonEmpty,
  DLQ_ALERT_WEBHOOK_URL: optionalNonEmpty,
  MONGODB_DB_NAME: optionalNonEmpty,
  OLLAMA_BASE_URL: optionalNonEmpty,
  OLLAMA_MODEL: optionalNonEmpty,
  GROQ_API_KEY: optionalNonEmpty,
  OPENAI_API_KEY: optionalNonEmpty,
  OPENROUTER_API_KEY: optionalNonEmpty,
  OPENROUTER_MODEL: optionalNonEmpty,
  OPENAICOMPATIBLE_BASE_URL: optionalNonEmpty,
  LLM_FALLBACK_PROVIDERS: optionalNonEmpty,
  N8N_WEBHOOK_URL: optionalNonEmpty,
  ENABLE_EMBEDDED_WORKER: optionalNonEmpty,
  OTEL_EXPORTER_OTLP_ENDPOINT: optionalNonEmpty,
  OTEL_SERVICE_NAME: optionalNonEmpty,
});

export type ApiEnv = z.infer<typeof ApiEnvSchema>;

export const REQUIRED_ENV_VARS = [
  'MONGODB_URI',
  'DATABASE_URL',
  'JWT_SECRET',
  'LLM_PROVIDER',
  'TEMPORAL_ADDRESS',
] as const;

export const OPTIONAL_ENV_DEFAULTS = [
  { key: 'PORT', defaultValue: '3000' },
  { key: 'NODE_ENV', defaultValue: 'development' },
  { key: 'LOG_LEVEL', defaultValue: 'info' },
] as const;

export const DEFAULT_CORS_ORIGINS: readonly string[] = [
  'https://nexus.vercel.app',
  'http://localhost:3000',
  'http://localhost:3001',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:3001',
];

/**
 * Validate startup environment variables. Throws on missing/invalid required variables
 * and logs warnings (never errors) for missing optional variables.
 */
export function validateEnv(
  rawEnv: Readonly<Record<string, string | undefined>> = process.env,
  logger: Pick<Logger, 'warn'> = new Logger('EnvValidation')
): ApiEnv {
  const parsed = ApiEnvSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const missingOrInvalid = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
      .join('; ');
    throw new Error(
      `Startup aborted — invalid or missing environment configuration: ${missingOrInvalid}`
    );
  }

  for (const { key, defaultValue } of OPTIONAL_ENV_DEFAULTS) {
    const rawValue = rawEnv[key];
    if (rawValue === undefined || rawValue.trim().length === 0) {
      logger.warn(
        `Optional environment variable "${key}" is not set; using default "${defaultValue}"`
      );
    }
  }

  if (parsed.data.JWT_SECRET.length < 32) {
    if (parsed.data.NODE_ENV === 'production') {
      throw new Error('Startup aborted — JWT_SECRET must be at least 32 characters in production');
    }
    logger.warn(
      'JWT_SECRET is shorter than 32 characters; use a 32+ character secret in production'
    );
  }

  if (parsed.data.LLM_PROVIDER === 'ollama' && parsed.data.OLLAMA_BASE_URL === undefined) {
    logger.warn(
      'Optional environment variable "OLLAMA_BASE_URL" is not set; using default "http://localhost:11434"'
    );
  }

  if (parsed.data.LLM_PROVIDER === 'groq' && parsed.data.GROQ_API_KEY === undefined) {
    logger.warn('LLM_PROVIDER is "groq" but GROQ_API_KEY is not set');
  }

  if (parsed.data.LLM_PROVIDER === 'openai' && parsed.data.OPENAI_API_KEY === undefined) {
    logger.warn('LLM_PROVIDER is "openai" but OPENAI_API_KEY is not set');
  }

  if (parsed.data.LLM_PROVIDER === 'openrouter' && parsed.data.OPENROUTER_API_KEY === undefined) {
    logger.warn('LLM_PROVIDER is "openrouter" but OPENROUTER_API_KEY is not set');
  }

  return parsed.data;
}

/**
 * Normalize an origin string by trimming whitespace and trailing slashes.
 */
export function normalizeCorsOrigin(origin: string): string {
  return origin.trim().replace(/\/+$/, '');
}

/**
 * Parse boolean-like env flag strings ("true", "1", "yes").
 */
export function isVercelPreviewCorsEnabled(rawValue?: string): boolean {
  if (rawValue === undefined) {
    return false;
  }
  const normalized = rawValue.trim().toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes';
}

/**
 * Resolve allowed CORS origins from defaults plus optional comma-separated CORS_ORIGINS.
 */
export function getAllowedCorsOrigins(corsOrigins?: string): readonly string[] {
  const normalizedDefaults = DEFAULT_CORS_ORIGINS.map(normalizeCorsOrigin);
  if (corsOrigins === undefined || corsOrigins.trim().length === 0) {
    return normalizedDefaults;
  }

  const customOrigins = corsOrigins
    .split(',')
    .map(normalizeCorsOrigin)
    .filter((origin) => origin.length > 0);

  return Array.from(new Set([...normalizedDefaults, ...customOrigins]));
}

/**
 * Validate whether an incoming request Origin header is permitted by NEXUS CORS policy.
 * Allows configured origins, Chrome Extension MV3 origins (`chrome-extension://*`),
 * and Vercel preview URLs (`https://*.vercel.app`) when explicitly enabled.
 */
export function isCorsOriginAllowed(
  origin: string | undefined,
  options: {
    readonly allowedOrigins?: readonly string[] | undefined;
    readonly allowVercelPreviews?: boolean | undefined;
  } = {}
): boolean {
  if (origin === undefined || origin.trim().length === 0) {
    return true;
  }

  const normalized = normalizeCorsOrigin(origin);
  const allowedOrigins = options.allowedOrigins ?? DEFAULT_CORS_ORIGINS;
  if (allowedOrigins.includes(normalized)) {
    return true;
  }

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return false;
  }

  if (parsed.protocol === 'chrome-extension:' && parsed.hostname.length > 0) {
    return true;
  }

  if (
    options.allowVercelPreviews === true &&
    parsed.protocol === 'https:' &&
    parsed.hostname.endsWith('.vercel.app') &&
    parsed.hostname.length > '.vercel.app'.length
  ) {
    return true;
  }

  return false;
}
