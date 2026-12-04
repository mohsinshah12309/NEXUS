import { describe, expect, it } from 'vitest';

import { BUILTIN_TOOL_NAMES, getRequiredApprovalsForTool, asToolId } from '@nexus/shared';

import {
  BUILTIN_TOOLS,
  createDefaultToolRegistry,
  validateAgainstJsonSchema,
  validateToolEndpointUrl,
} from './index';

describe('@nexus/tool-registry Phase 15 unit tests', () => {
  it('registers all 6 built-in tools with schemas, risk levels, and examples', async () => {
    const registry = createDefaultToolRegistry();
    expect(registry.list().map((t) => t.name)).toEqual([...BUILTIN_TOOL_NAMES]);

    const readLogs = BUILTIN_TOOLS.find((t) => t.name === 'read-logs');
    expect(readLogs).toBeDefined();
    if (readLogs === undefined) {
      throw new Error('Expected read-logs built-in tool');
    }

    const res = await registry.dryRun(readLogs, {
      service: 'checkout-api',
      level: 'error',
      limit: 5,
    });
    expect(res.inputValid).toBe(true);
    expect(res.outputValid).toBe(true);
    expect(res.validationErrors).toEqual([]);
  });

  it('rejects invalid input and invalid simulated output against JSON Schemas', async () => {
    const registry = createDefaultToolRegistry();
    const restart = BUILTIN_TOOLS.find((t) => t.name === 'restart-service');
    if (restart === undefined) {
      throw new Error('Expected restart-service built-in tool');
    }

    const badInput = await registry.dryRun(restart, { service: 'api' });
    expect(badInput.inputValid).toBe(false);
    expect(badInput.validationErrors.length).toBeGreaterThan(0);

    const badOutput = await registry.dryRun(
      restart,
      { service: 'api', environment: 'staging', reason: 'Memory leak remediation' },
      { service: 'api', restarted: 'not-a-boolean' }
    );
    expect(badOutput.inputValid).toBe(true);
    expect(badOutput.outputValid).toBe(false);
    expect(badOutput.validationErrors.some((err) => err.includes('expected boolean'))).toBe(true);
  });

  it('synthesizes dry-run output for custom tools and enforces irreversible double approval helper', async () => {
    const registry = createDefaultToolRegistry();
    const customTool = {
      id: asToolId('11111111-2222-4333-8444-555555555555'),
      name: 'purge-stale-snapshots',
      description: 'Permanently delete expired DB snapshots',
      category: 'database' as const,
      provider: 'http' as const,
      riskLevel: 'high' as const,
      isIrreversible: true,
      endpoint: 'https://ops.example.com/snapshots/purge',
      inputSchema: {
        type: 'object' as const,
        required: ['snapshotId'],
        additionalProperties: false,
        properties: {
          snapshotId: { type: 'string' as const, format: 'uuid' as const },
        },
      },
      outputSchema: {
        type: 'object' as const,
        required: ['deletedCount', 'status'],
        additionalProperties: false,
        properties: {
          deletedCount: { type: 'integer' as const, minimum: 1 },
          status: { type: 'string' as const },
        },
      },
    };

    expect(getRequiredApprovalsForTool(customTool)).toBe(2);

    const dryRun = await registry.dryRun(customTool, {
      snapshotId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    });
    expect(dryRun.inputValid).toBe(true);
    expect(dryRun.outputValid).toBe(true);

    const schemaCheck = validateAgainstJsonSchema(
      customTool.inputSchema,
      { snapshotId: 'not-a-uuid' },
      '$.input'
    );
    expect(schemaCheck.valid).toBe(false);
  });

  it('blocks SSRF metadata hosts and unsafe endpoint schemes', () => {
    expect(validateToolEndpointUrl('https://api.example.com/webhook').valid).toBe(true);
    expect(validateToolEndpointUrl('http://169.254.169.254/latest/meta-data').valid).toBe(false);
    expect(validateToolEndpointUrl('file:///etc/passwd').valid).toBe(false);
  });
});
