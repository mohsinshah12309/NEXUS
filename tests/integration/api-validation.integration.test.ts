import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { BadRequestException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  CreateAgentRequest,
  CreateExecutionRequest,
  HealthResponse,
  validateRequest,
} from '@nexus/contracts';

import type * as AppModuleFile from '../../apps/api/src/app.module';
import type * as ZodPipeModuleFile from '../../apps/api/src/common/zod-validation.pipe';

describe('NestJS API Zod validation integration', () => {
  let baseUrl = '';
  let closeApp: (() => Promise<void>) | undefined;

  beforeAll(async () => {
    const appModuleUrl = pathToFileURL(
      path.resolve(process.cwd(), 'apps/api/dist/app.module.js')
    ).href;
    const pipeUrl = pathToFileURL(
      path.resolve(process.cwd(), 'apps/api/dist/common/zod-validation.pipe.js')
    ).href;

    const { AppModule } = (await import(appModuleUrl)) as typeof AppModuleFile;
    const { ZodValidationPipe } = (await import(pipeUrl)) as typeof ZodPipeModuleFile;

    const app = await NestFactory.create(AppModule, { logger: false });
    app.setGlobalPrefix('api/v1');

    const httpAdapter = app.getHttpAdapter();
    const agentPipe = new ZodValidationPipe(CreateAgentRequest);

    const parseJsonBody = (
      req: {
        body?: unknown;
        on: (ev: string, cb: (chunk?: Buffer | string) => void) => void;
      },
      _res: unknown,
      next: () => void
    ): void => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk?: Buffer | string) => {
        if (chunk !== undefined) {
          chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
        }
      });
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf-8');
        req.body = raw.length > 0 ? (JSON.parse(raw) as unknown) : {};
        next();
      });
    };

    httpAdapter.post(
      '/api/v1/test-pipe/agents',
      parseJsonBody,
      (
        req: { body?: unknown },
        res: { status: (code: number) => { json: (v: unknown) => void } }
      ) => {
        try {
          const parsed = agentPipe.transform(req.body);
          res.status(201).json({ received: parsed });
        } catch (error) {
          if (error instanceof BadRequestException) {
            res.status(error.getStatus()).json(error.getResponse());
            return;
          }
          throw error;
        }
      }
    );

    httpAdapter.post(
      '/api/v1/test-middleware/executions',
      parseJsonBody,
      validateRequest(CreateExecutionRequest),
      (
        req: { body?: unknown },
        res: { status: (code: number) => { json: (v: unknown) => void } }
      ) => {
        res.status(200).json({ validated: req.body });
      }
    );

    await app.listen(0, '127.0.0.1');
    const server = app.getHttpServer() as { address(): AddressInfo };
    const address = server.address();
    baseUrl = `http://127.0.0.1:${address.port}/api/v1`;
    closeApp = async (): Promise<void> => {
      await app.close();
    };
  });

  afterAll(async () => {
    if (closeApp !== undefined) {
      await closeApp();
    }
  });

  it('should validate GET /api/v1/health response against HealthResponse contract', async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    const json: unknown = await res.json();
    expect(HealthResponse.safeParse(json).success).toBe(true);
  });

  it('should return 400 with Zod error details for invalid POST body via ZodValidationPipe', async () => {
    const res = await fetch(`${baseUrl}/test-pipe/agents`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: '',
        description: 'bad payload',
        modelConfig: { provider: 'unknown', model: '', temperature: 5, maxTokens: 0 },
        budgetLimit: -10,
      }),
    });

    expect(res.status).toBe(400);
    const body = (await res.json()) as {
      status: string;
      message: string;
      code: string;
      details: { path: string }[];
    };
    expect(body.status).toBe('error');
    expect(body.message).toBe('Validation failed');
    expect(body.code).toBe('VALIDATION_ERROR');
    expect(body.details.some((issue) => issue.path === 'name')).toBe(true);
    expect(body.details.some((issue) => issue.path === 'budgetLimit')).toBe(true);
  });

  it('should accept valid POST body via ZodValidationPipe and apply defaults', async () => {
    const res = await fetch(`${baseUrl}/test-pipe/agents`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Incident Triage Agent',
        description: 'Triages incoming alerts',
        modelConfig: {
          provider: 'groq',
          model: 'llama3-8b-8192',
          temperature: 0.1,
          maxTokens: 1024,
        },
        budgetLimit: 15,
      }),
    });

    expect(res.status).toBe(201);
    const body = (await res.json()) as { received: { toolPermissions: string[] } };
    expect(body.received.toolPermissions).toEqual([]);
  });

  it('should return 400 with Zod error details via validateRequest Express middleware', async () => {
    const invalidRes = await fetch(`${baseUrl}/test-middleware/executions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ workflowVersionId: 'not-a-uuid' }),
    });
    expect(invalidRes.status).toBe(400);
    const errBody = (await invalidRes.json()) as { status: string; code: string };
    expect(errBody.status).toBe('error');
    expect(errBody.code).toBe('VALIDATION_ERROR');

    const validRes = await fetch(`${baseUrl}/test-middleware/executions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        workflowVersionId: '44444444-4444-4444-8444-444444444444',
      }),
    });
    expect(validRes.status).toBe(200);
    const okBody = (await validRes.json()) as { validated: { input: Record<string, unknown> } };
    expect(okBody.validated.input).toEqual({});
  });
});
