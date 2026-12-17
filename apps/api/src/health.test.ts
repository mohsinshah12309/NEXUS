import http from 'node:http';
import net, { type AddressInfo } from 'node:net';

import { describe, expect, it, vi } from 'vitest';

import { CORS_PREFLIGHT_MAX_AGE_SECONDS } from './app';
import {
  getAllowedCorsOrigins,
  isCorsOriginAllowed,
  isVercelPreviewCorsEnabled,
} from './config/env';
import { HealthController } from './health.controller';
import { HealthService, checkTcpReachability, parseHostPort } from './health.service';
import { WebhookApprovalNotifier } from './modules/approvals/approvals.store';
import { BudgetsService } from './modules/costs/budgets.service';
import { type CostsStore, type PersistedBudgetLimit } from './modules/costs/costs.store';
import { WebhookDlqAlertNotifier } from './modules/dlq/dlq.service';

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
          checkWorker: async () => ({ status: 'up', latencyMs: 3, message: 'ok' }),
        }
      );

      expect(health.status).toBe('ok');
      expect(health.checks).toEqual({
        mongodb: true,
        postgres: true,
        database: true,
        temporal: true,
        llm: true,
        worker: true,
      });
      expect(health.dependencies?.['mongodb']?.status).toBe('up');
      expect(health.dependencies?.['worker']?.status).toBe('up');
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
          checkWorker: async () => ({ status: 'up', latencyMs: 3, message: 'ok' }),
        }
      );

      expect(health.status).toBe('degraded');
      expect(health.checks['database']).toBe(true);
      expect(health.checks['temporal']).toBe(false);
    });

    it('should return degraded when worker heartbeat is down', async () => {
      const service = new HealthService();
      const health = await service.getHealth(
        {},
        {
          checkMongo: async () => ({ status: 'up', latencyMs: 5, message: 'ok' }),
          checkPostgres: async () => ({ status: 'up', latencyMs: 6, message: 'ok' }),
          checkTemporal: async () => ({ status: 'up', latencyMs: 2, message: 'ok' }),
          checkLLM: async () => ({ status: 'up', latencyMs: 8, message: 'ok' }),
          checkWorker: async () => ({ status: 'down', latencyMs: 4, message: 'worker offline' }),
        }
      );

      expect(health.status).toBe('degraded');
      expect(health.checks['worker']).toBe(false);
      expect(health.dependencies?.['worker']?.message).toContain('worker offline');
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
          checkWorker: async () => ({ status: 'down', latencyMs: 10, message: 'db down' }),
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

  describe('Phase 66 keep-alive, dynamic CORS, and real webhook dispatchers', () => {
    it('returns lightweight keepalive payload and manages opt-in self-keepalive timer lifecycle', async () => {
      const service = new HealthService();
      const controller = new HealthController(service);

      const ping = controller.keepalive();
      expect(ping.status).toBe('alive');
      expect(typeof ping.uptimeSeconds).toBe('number');
      expect(Number.isNaN(Date.parse(ping.timestamp))).toBe(false);

      expect(service.startKeepaliveTimer({})).toBe(false);
      expect(service.isKeepaliveTimerActive()).toBe(false);

      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response('ok', { status: 200 }));
      expect(
        service.startKeepaliveTimer(
          {
            KEEPALIVE_PING_URL: 'https://nexus-api.onrender.com/health/keepalive',
            KEEPALIVE_INTERVAL_MS: '1500',
          },
          fetchMock
        )
      ).toBe(true);
      expect(service.isKeepaliveTimerActive()).toBe(true);

      expect(
        await service.pingKeepaliveTarget(
          'https://nexus-api.onrender.com/health/keepalive',
          fetchMock
        )
      ).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const failingFetch = vi.fn<typeof fetch>().mockRejectedValue(new Error('network down'));
      expect(
        await service.pingKeepaliveTarget(
          'https://nexus-api.onrender.com/health/keepalive',
          failingFetch
        )
      ).toBe(false);

      await service.onModuleDestroy();
      expect(service.isKeepaliveTimerActive()).toBe(false);
    });

    it('validates CORS origins with trailing-slash trimming, Chrome extensions, Vercel previews, and 86400s maxAge', () => {
      expect(CORS_PREFLIGHT_MAX_AGE_SECONDS).toBe(86400);

      const allowed = getAllowedCorsOrigins('https://ops.nexus.dev///, http://localhost:4100/');
      expect(allowed).toContain('https://ops.nexus.dev');
      expect(allowed).toContain('http://localhost:4100');

      expect(isCorsOriginAllowed(undefined, { allowedOrigins: allowed })).toBe(true);
      expect(isCorsOriginAllowed('https://ops.nexus.dev/', { allowedOrigins: allowed })).toBe(true);
      expect(
        isCorsOriginAllowed('chrome-extension://abcdefghijklmnop', { allowedOrigins: allowed })
      ).toBe(true);
      expect(
        isCorsOriginAllowed('https://nexus-git-feat-ui.vercel.app', {
          allowedOrigins: allowed,
          allowVercelPreviews: false,
        })
      ).toBe(false);
      expect(
        isCorsOriginAllowed('https://nexus-git-feat-ui.vercel.app', {
          allowedOrigins: allowed,
          allowVercelPreviews: true,
        })
      ).toBe(true);
      expect(
        isCorsOriginAllowed('https://evil.vercel.app.attacker.com', {
          allowedOrigins: allowed,
          allowVercelPreviews: true,
        })
      ).toBe(false);
      expect(isVercelPreviewCorsEnabled('true')).toBe(true);
      expect(isVercelPreviewCorsEnabled('false')).toBe(false);
    });

    it('dispatches real HTTP POST webhooks for BudgetsService, WebhookApprovalNotifier, and WebhookDlqAlertNotifier', async () => {
      const budgetLimit: PersistedBudgetLimit = {
        id: 'budget-1',
        organizationId: 'org-1',
        agentId: null,
        scopeKey: 'org',
        monthlyLimitUsd: 10,
        alertThresholdPct: 80,
        hardLimitPct: 100,
        carryOver: false,
        carriedOverBalanceUsd: 0,
        resetDayOfMonth: 1,
        lastAlertSentPeriod: null,
        webhookUrl: 'https://hooks.example.com/budget',
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const markBudgetAlertSentScoped = vi.fn().mockResolvedValue(undefined);
      const mockCostsStore = {
        listBudgetLimitsScoped: vi.fn().mockResolvedValue([budgetLimit]),
        listCostRecordsScoped: vi.fn().mockResolvedValue([{ total: 8.5 }]),
        markBudgetAlertSentScoped,
      } as unknown as CostsStore;
      const budgetFetch = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 202 }));
      const budgetsService = new BudgetsService(mockCostsStore, undefined, budgetFetch);

      const check = await budgetsService.checkBudget({
        organizationId: 'org-1',
        dto: { operation: 'new_execution', estimatedAdditionalCostUsd: 0 },
      });
      expect(check.status).toBe('warning');
      expect(budgetFetch).toHaveBeenCalledWith(
        'https://hooks.example.com/budget',
        expect.objectContaining({ method: 'POST' })
      );
      expect(budgetsService.dispatchedAlerts[0]?.deliveryStatus).toBe('delivered');
      expect(budgetsService.dispatchedAlerts[0]?.httpStatus).toBe(202);

      // Unconfigured approval/DLQ notifiers degrade cleanly without HTTP calls
      const prevApprovalUrl = process.env['APPROVAL_WEBHOOK_URL'];
      const prevDlqUrl = process.env['DLQ_ALERT_WEBHOOK_URL'];
      delete process.env['APPROVAL_WEBHOOK_URL'];
      delete process.env['DLQ_ALERT_WEBHOOK_URL'];
      try {
        const unusedFetch = vi.fn<typeof fetch>();
        const unconfiguredApproval = new WebhookApprovalNotifier(undefined, unusedFetch);
        await unconfiguredApproval.notify({
          event: 'approval_requested',
          organizationId: 'org-1',
          approvalId: 'apr-1',
          executionId: 'exec-1',
          action: 'restart-service',
          riskLevel: 'high',
          proposedBy: 'agent-1',
          recipientRole: 'approver',
          channels: ['slack'],
          context: {
            whatAction: 'restart-service',
            why: 'timeout',
            system: 'k8s',
            evidence: [],
            permissionsRequired: ['executions:approve'],
          },
          dispatchedAt: new Date().toISOString(),
        });
        expect(unusedFetch).not.toHaveBeenCalled();
        expect(unconfiguredApproval.getDeliveryHistory()[0]?.status).toBe('unconfigured');

        const configuredApprovalFetch = vi
          .fn<typeof fetch>()
          .mockResolvedValue(new Response('ok', { status: 200 }));
        const configuredApproval = new WebhookApprovalNotifier(
          'https://hooks.example.com/approvals',
          configuredApprovalFetch
        );
        const payload = unconfiguredApproval.getDeliveredNotifications()[0];
        if (payload === undefined) {
          throw new Error('Expected captured approval notification payload');
        }
        await configuredApproval.notify(payload);
        expect(configuredApprovalFetch).toHaveBeenCalledWith(
          'https://hooks.example.com/approvals',
          expect.objectContaining({ method: 'POST' })
        );
        expect(configuredApproval.getDeliveryHistory()[0]?.status).toBe('delivered');

        const dlqFetch = vi.fn<typeof fetch>().mockRejectedValue(new Error('timeout'));
        const dlqNotifier = new WebhookDlqAlertNotifier('https://hooks.example.com/dlq', dlqFetch);
        await dlqNotifier.notifyOrgAdmin({
          organizationId: 'org-1',
          pendingCount: 6,
          threshold: 5,
          latestEntryId: 'dlq-1',
          latestExecutionId: 'exec-9',
          triggeredAt: new Date().toISOString(),
        });
        expect(dlqFetch).toHaveBeenCalledTimes(1);
        expect(dlqNotifier.deliveryHistory[0]?.status).toBe('failed');
        expect(dlqNotifier.deliveryHistory[0]?.error).toContain('timeout');
      } finally {
        if (prevApprovalUrl !== undefined) process.env['APPROVAL_WEBHOOK_URL'] = prevApprovalUrl;
        if (prevDlqUrl !== undefined) process.env['DLQ_ALERT_WEBHOOK_URL'] = prevDlqUrl;
      }
    });
  });
});
