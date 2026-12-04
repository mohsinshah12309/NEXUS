import {
  type ArgumentsHost,
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  type INestApplication,
} from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { registerApiShutdownHandlers } from './app';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor';
import { requestIdMiddleware, resolveRequestId } from './common/middleware/request-id.middleware';
import { traceContextMiddleware } from './common/middleware/trace-context.middleware';
import { REQUIRED_ENV_VARS, getAllowedCorsOrigins, validateEnv } from './config/env';

const BASE_REQUIRED_ENV: Readonly<Record<string, string>> = {
  MONGODB_URI: 'mongodb://localhost:27017/nexus',
  DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/nexus_relational',
  JWT_SECRET: '0123456789abcdef0123456789abcdef',
  LLM_PROVIDER: 'ollama',
  TEMPORAL_ADDRESS: 'localhost:7233',
};

describe('@nexus/api core & Phase 9 env validation', () => {
  describe('validateEnv & CORS', () => {
    it('should succeed with required vars, apply defaults, and log warnings for missing optional vars', () => {
      const warn = vi.fn();
      const env = validateEnv(BASE_REQUIRED_ENV, { warn });

      expect(env.NODE_ENV).toBe('development');
      expect(env.PORT).toBe(3000);
      expect(env.LOG_LEVEL).toBe('info');
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('Optional environment variable "PORT"')
      );
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('Optional environment variable "NODE_ENV"')
      );
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('Optional environment variable "LOG_LEVEL"')
      );
    });

    it('should throw a clear error when any required environment variable is missing', () => {
      const warn = vi.fn();
      expect(() => validateEnv({}, { warn })).toThrow('Startup aborted');

      for (const requiredKey of REQUIRED_ENV_VARS) {
        const partial = { ...BASE_REQUIRED_ENV };
        delete partial[requiredKey];
        expect(() => validateEnv(partial, { warn })).toThrow(requiredKey);
      }
    });

    it('should reject short JWT_SECRET in production and invalid PORT/NODE_ENV', () => {
      const warn = vi.fn();
      expect(() =>
        validateEnv(
          { ...BASE_REQUIRED_ENV, NODE_ENV: 'production', JWT_SECRET: 'too-short' },
          { warn }
        )
      ).toThrow('at least 32 characters');

      expect(() => validateEnv({ ...BASE_REQUIRED_ENV, PORT: 'not-a-number' }, { warn })).toThrow(
        'invalid or missing environment configuration'
      );
      expect(() => validateEnv({ ...BASE_REQUIRED_ENV, NODE_ENV: 'staging' }, { warn })).toThrow(
        'invalid or missing environment configuration'
      );
    });

    it('should include https://nexus.vercel.app, localhost, and custom CORS_ORIGINS', () => {
      const origins = getAllowedCorsOrigins('https://admin.nexus.dev, http://localhost:4000');
      expect(origins).toContain('https://nexus.vercel.app');
      expect(origins).toContain('http://localhost:3000');
      expect(origins).toContain('https://admin.nexus.dev');
      expect(origins).toContain('http://localhost:4000');
    });
  });

  describe('requestIdMiddleware', () => {
    it('should reuse valid X-Request-Id header and echo it on response', () => {
      const req: { headers: Record<string, string>; requestId?: string } = {
        headers: { 'x-request-id': 'req-12345' },
      };
      const setHeader = vi.fn();
      const next = vi.fn();

      requestIdMiddleware(req, { setHeader }, next);

      expect(req.requestId).toBe('req-12345');
      expect(setHeader).toHaveBeenCalledWith('X-Request-Id', 'req-12345');
      expect(next).toHaveBeenCalledTimes(1);
    });

    it('should generate a UUID when X-Request-Id is missing or blank', () => {
      const id = resolveRequestId({ 'x-request-id': '   ' });
      expect(id).toMatch(/^[0-9a-f-]{36}$/i);
    });
  });

  describe('GlobalExceptionFilter', () => {
    function createMockHost(requestId = 'req-err-1'): {
      host: ArgumentsHost;
      status: ReturnType<typeof vi.fn>;
      json: ReturnType<typeof vi.fn>;
    } {
      const json = vi.fn();
      const status = vi.fn().mockReturnValue({ json });
      const host = {
        switchToHttp: (): {
          getRequest: () => { method: string; url: string; requestId: string };
          getResponse: () => { status: typeof status; json: typeof json };
        } => ({
          getRequest: (): { method: string; url: string; requestId: string } => ({
            method: 'GET',
            url: '/api/v1/test',
            requestId,
          }),
          getResponse: (): { status: typeof status; json: typeof json } => ({ status, json }),
        }),
      } as unknown as ArgumentsHost;

      return { host, status, json };
    }

    it('should preserve structured validation error envelopes on HttpException', () => {
      const filter = new GlobalExceptionFilter();
      const { host, status, json } = createMockHost('req-400');

      filter.catch(
        new BadRequestException({
          status: 'error',
          message: 'Validation failed',
          code: 'VALIDATION_ERROR',
          details: [{ path: 'name', message: 'Required', code: 'too_small' }],
        }),
        host
      );

      expect(status).toHaveBeenCalledWith(400);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'error',
          message: 'Validation failed',
          code: 'VALIDATION_ERROR',
          requestId: 'req-400',
        })
      );
    });

    it('should mask internal error stack traces behind HTTP 500', () => {
      const filter = new GlobalExceptionFilter();
      const { host, status, json } = createMockHost('req-500');

      filter.catch(new Error('Sensitive database connection string leak'), host);

      expect(status).toHaveBeenCalledWith(500);
      expect(json).toHaveBeenCalledWith({
        status: 'error',
        message: 'Internal server error',
        code: 'INTERNAL_SERVER_ERROR',
        requestId: 'req-500',
      });
    });
  });

  describe('LoggingInterceptor', () => {
    it('should pass through observable values and handle error streams', async () => {
      const interceptor = new LoggingInterceptor();
      const context = {
        switchToHttp: (): {
          getRequest: () => { method: string; url: string; requestId: string };
          getResponse: () => { statusCode: number };
        } => ({
          getRequest: (): { method: string; url: string; requestId: string } => ({
            method: 'GET',
            url: '/health',
            requestId: 'req-log-1',
          }),
          getResponse: (): { statusCode: number } => ({ statusCode: 200 }),
        }),
      } as unknown as ExecutionContext;

      const okHandler: CallHandler = { handle: () => of({ ok: true }) };
      await expect(
        new Promise((resolve) => {
          interceptor.intercept(context, okHandler).subscribe(resolve);
        })
      ).resolves.toEqual({ ok: true });

      const errHandler: CallHandler = { handle: () => throwError(() => new Error('boom')) };
      await expect(
        new Promise((_resolve, reject) => {
          interceptor.intercept(context, errHandler).subscribe({ error: reject });
        })
      ).rejects.toThrow('boom');
    });
  });

  describe('registerApiShutdownHandlers', () => {
    it('should close the NestJS application once on SIGTERM and clean up listeners', async () => {
      const close = vi.fn().mockResolvedValue(undefined);
      const fakeApp = { close } as unknown as INestApplication;
      const logger = { log: vi.fn(), error: vi.fn() };

      const cleanup = registerApiShutdownHandlers(fakeApp, logger, false);
      process.emit('SIGTERM', 'SIGTERM');
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(close).toHaveBeenCalledTimes(1);
      cleanup();
    });
  });

  describe('traceContextMiddleware', () => {
    it('propagates incoming W3C traceparent and emits traceparent header when absent', () => {
      const headersSent: Record<string, string> = {};
      const next = vi.fn();
      const incoming = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
      const req: { headers: Record<string, string>; traceparent?: string; traceId?: string } = {
        headers: { traceparent: incoming },
      };

      traceContextMiddleware(
        req,
        {
          setHeader: (name, value): void => {
            headersSent[name] = value;
          },
        },
        next
      );

      expect(req.traceparent).toBe(incoming);
      expect(req.traceId).toBe('4bf92f3577b34da6a3ce929d0e0e4736');
      expect(headersSent['traceparent']).toBe(incoming);
      expect(next).toHaveBeenCalledTimes(1);
    });
  });
});
