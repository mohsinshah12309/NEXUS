import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { formatCliOutput, loadCliConfig, runNexusCli, saveCliConfig } from './index';

describe('Phase 57 nexus CLI tests', () => {
  const createdTempDirs: string[] = [];

  it('starts an incident without persisting environment credentials', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'incident-cli-'));
    createdTempDirs.push(dir);
    const configPath = path.join(dir, 'config.json'),
      file = path.join(dir, 'incident.json');
    await fs.writeFile(file, JSON.stringify({ title: 'fixture' }));
    vi.stubEnv('NEXUS_ACCESS_TOKEN', 'fixture-only');
    try {
      const writeOut = vi.fn(),
        fetchImpl = vi.fn().mockResolvedValue(Response.json({ ok: true }));
      const deps = { configPath, writeOut, fetchImpl };
      await runNexusCli(['node', 'nexus', 'config', 'set', '--org-id', 'example'], deps);
      await runNexusCli(['node', 'nexus', 'incident', 'start', file], deps);
      expect(fetchImpl).toHaveBeenCalledWith(
        expect.stringContaining('/executions/workflows/incident'),
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({ Authorization: 'Bearer fixture-only' }),
        })
      );
      expect(
        JSON.stringify(writeOut.mock.calls) + (await fs.readFile(configPath, 'utf8'))
      ).not.toContain('fixture-only');
      await expect(
        runNexusCli(['node', 'nexus', 'incident', 'start', file + 'missing'], deps)
      ).rejects.toThrow();
    } finally {
      vi.unstubAllEnvs();
    }
  });
  afterEach(async () => {
    for (const dir of createdTempDirs) {
      await fs.rm(dir, { recursive: true, force: true });
    }
    createdTempDirs.length = 0;
  });

  it('persists ~/.nexus/config.json and formats JSON and table output cleanly', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'nexus-cli-'));
    createdTempDirs.push(tmpDir);
    const configFile = path.join(tmpDir, '.nexus', 'config.json');

    await saveCliConfig(
      { baseUrl: 'https://api.nexus.example/api/v1', apiKey: 'k-123', defaultOutput: 'json' },
      configFile
    );
    const loaded = await loadCliConfig(configFile);
    expect(loaded.baseUrl).toBe('https://api.nexus.example/api/v1');
    expect(loaded.apiKey).toBe('k-123');

    const table = formatCliOutput([{ name: 'triage', status: 'production' }], 'table');
    expect(table).toContain('name | status');
    expect(table).toContain('triage | production');
  });

  it('executes agents, workflows validate, executions inspect, evaluations run, promote, chaos & interactive approvals', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'nexus-cli-run-'));
    createdTempDirs.push(tmpDir);
    const configPath = path.join(tmpDir, 'config.json');
    const workflowFile = path.join(tmpDir, 'wf.json');

    await fs.writeFile(
      workflowFile,
      JSON.stringify({
        name: 'cli-test-workflow',
        description: 'CLI validated workflow definition',
        triggers: [{ type: 'webhook', config: { source: 'grafana' } }],
        steps: [
          {
            stepId: 's1',
            agentId: '11111111-1111-4111-8111-111111111111',
            inputMapping: {},
            outputMapping: {},
            dependsOn: [],
            retryPolicy: { maximumAttempts: 2, initialInterval: '1s', backoffCoefficient: 2 },
            timeout: '30s',
          },
        ],
      })
    );

    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      const target = String(url);
      if (target.includes('/agents/ver-1/promote')) {
        return new Response(JSON.stringify({ id: 'ver-1', status: 'staging' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (target.includes('/agents')) {
        return new Response(
          JSON.stringify({
            items: [{ id: 'a1', name: 'triage-agent', status: 'production' }],
            pagination: { page: 1, limit: 20, total: 1, totalPages: 1, hasNext: false },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (target.includes('/executions/exec-77')) {
        return new Response(JSON.stringify({ id: 'exec-77', status: 'completed' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (target.includes('/evaluations/runs')) {
        return new Response(JSON.stringify({ runId: 'eval-99', passRate: 1 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (target.includes('/failure-lab/experiments')) {
        return new Response(JSON.stringify({ scenario: 'llm_timeout', resilienceScorePct: 100 }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (target.includes('/approvals?status=pending')) {
        return new Response(
          JSON.stringify({ items: [{ id: 'apr-cli-1', action: 'restart', reason: 'SLA' }] }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (target.includes('/approvals/apr-cli-1/decide') && init?.method === 'POST') {
        return new Response(JSON.stringify({ id: 'apr-cli-1', status: 'approved' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });

    const outputs: string[] = [];
    const deps = {
      configPath,
      fetchImpl: fetchMock,
      writeOut: (t: string): void => {
        outputs.push(t);
      },
      prompter: async () => ({
        approvalId: 'apr-cli-1',
        decision: 'approved' as const,
        comment: 'Approved in CLI test',
      }),
    };

    await runNexusCli(['node', 'nexus', '--output', 'json', 'agents', 'list'], deps);
    await runNexusCli(
      ['node', 'nexus', '--output', 'json', 'workflows', 'validate', workflowFile],
      deps
    );
    await runNexusCli(
      ['node', 'nexus', '--output', 'json', 'executions', 'inspect', 'exec-77'],
      deps
    );
    await runNexusCli(
      ['node', 'nexus', '--output', 'json', 'evaluations', 'run', '--agent', 'a1'],
      deps
    );
    await runNexusCli(
      [
        'node',
        'nexus',
        '--output',
        'json',
        'agents',
        'promote',
        '--version',
        'ver-1',
        '--environment',
        'staging',
      ],
      deps
    );
    await runNexusCli(
      ['node', 'nexus', '--output', 'json', 'chaos', 'run', '--scenario', 'llm_timeout'],
      deps
    );
    await runNexusCli(['node', 'nexus', '--output', 'json', 'approvals', 'decide'], deps);

    const combined = outputs.join('\n');
    expect(combined).toContain('triage-agent');
    expect(combined).toContain('"valid": true');
    expect(combined).toContain('exec-77');
    expect(combined).toContain('eval-99');
    expect(combined).toContain('staging');
    expect(combined).toContain('llm_timeout');
    expect(combined).toContain('apr-cli-1');
  });
});
