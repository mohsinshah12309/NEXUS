import http from 'node:http';
import net, { type AddressInfo } from 'node:net';

import { describe, expect, it } from 'vitest';

import { HealthService, checkTcpReachability, parseHostPort } from './health.service';

describe('@nexus/api HealthService', () => {
  describe('parseHostPort & checkTcpReachability', () => {
    it('should parse valid host:port strings and reject invalid addresses', () => {
      expect(parseHostPort('localhost:7233')).toEqual({ host: 'localhost', port: 7233 });
      expect(parseHostPort('[::1]:7233')).toEqual({ host: '::1', port: 7233 });
      expect(() => parseHostPort('localhost')).toThrow('Invalid host:port');
      expect(() => parseHostPort('localhost:99999')).toThrow('Invalid port');
    });

    it('should detect reachable vs closed TCP ports', async () => {
      const server = net.createServer();
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = (server.address() as AddressInfo).port;

      expect(await checkTcpReachability('127.0.0.1', port, 1000)).toBe(true);

      await new Promise<void>((resolve) => server.close(() => resolve()));
      expect(await checkTcpReachability('127.0.0.1', port, 500)).toBe(false);
    });
  });

  describe('overall status aggregation', () => {
    it('should return ok when all dependencies are up', async () => {
      const service = new HealthService();
      const health = await service.getHealth(
        {},
        {
          checkMongo: async () => ({ status: 'up', latencyMs: 5, message: 'ok' }),
          checkPostgres: async () => ({ status: 'up', latencyMs: 6, message: 'ok' }),
          checkTemporal: async () => ({ status: 'up', latencyMs: 2, message: 'ok' }),
          checkLLM: async () => ({ status: 'up', latencyMs: 8, message: 'ok' }),
        }
      );

      expect(health.status).toBe('ok');
      expect(health.checks).toEqual({
        mongodb: true,
        postgres: true,
        database: true,
        temporal: true,
        llm: true,
      });
      expect(health.dependencies?.['mongodb']?.status).toBe('up');
    });

    it('should return degraded when databases are up but Temporal is down', async () => {
      const service = new HealthService();
      const health = await service.getHealth(
        {},
        {
          checkMongo: async () => ({ status: 'up', latencyMs: 5, message: 'ok' }),
          checkPostgres: async () => ({ status: 'up', latencyMs: 6, message: 'ok' }),
          checkTemporal: async () => ({ status: 'down', latencyMs: 50, message: 'refused' }),
          checkLLM: async () => ({ status: 'up', latencyMs: 8, message: 'ok' }),
        }
      );

      expect(health.status).toBe('degraded');
      expect(health.checks['database']).toBe(true);
      expect(health.checks['temporal']).toBe(false);
    });

    it('should return down when both databases are down', async () => {
      const service = new HealthService();
      const health = await service.getHealth(
        {},
        {
          checkMongo: async () => ({ status: 'down', latencyMs: 100, message: 'timeout' }),
          checkPostgres: async () => ({ status: 'down', latencyMs: 100, message: 'timeout' }),
          checkTemporal: async () => ({ status: 'up', latencyMs: 2, message: 'ok' }),
          checkLLM: async () => ({ status: 'up', latencyMs: 8, message: 'ok' }),
        }
      );

      expect(health.status).toBe('down');
      expect(health.checks['database']).toBe(false);
    });
  });

  describe('unconfigured and Ollama HTTP probe checks', () => {
    it('should report unconfigured for missing environment variables', async () => {
      const service = new HealthService();
      expect((await service.checkMongo({})).status).toBe('unconfigured');
      expect((await service.checkPostgres({})).status).toBe('unconfigured');
      expect((await service.checkTemporal({})).status).toBe('unconfigured');
      expect((await service.checkLLM({})).status).toBe('unconfigured');
      expect((await service.checkLLM({ LLM_PROVIDER: 'groq' })).status).toBe('unconfigured');
    });

    it('should probe Ollama /api/tags endpoint and report up or down accurately', async () => {
      let respondOk = true;
      const server = http.createServer((_req, res) => {
        if (respondOk) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ models: [{ name: 'llama3.1:8b' }] }));
        } else {
          res.writeHead(503);
          res.end('unavailable');
        }
      });

      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = (server.address() as AddressInfo).port;
      const service = new HealthService();

      try {
        const up = await service.checkLLM({
          LLM_PROVIDER: 'ollama',
          OLLAMA_BASE_URL: `http://127.0.0.1:${port}`,
        });
        expect(up.status).toBe('up');
        expect(up.message).toContain('1 models');

        respondOk = false;
        const down = await service.checkLLM({
          LLM_PROVIDER: 'ollama',
          OLLAMA_BASE_URL: `http://127.0.0.1:${port}`,
        });
        expect(down.status).toBe('down');
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
  });
});
