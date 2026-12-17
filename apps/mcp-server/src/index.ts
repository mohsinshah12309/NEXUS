/**
 * @nexus/mcp-server - MCP Server Entry Point & Stdio Transport Runner
 * Phase 55: Expose NEXUS read-only tools over MCP stdio
 */

// eslint-disable-next-line import/no-unresolved -- NodeNext ESM subpath export in @modelcontextprotocol/sdk
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

import type { AgentStatus } from '@nexus/shared';

import { type NexusMcpServerConfig, NexusMcpController } from './server';

export * from './server';

export function initializeMCPServer(): AgentStatus {
  // eslint-disable-next-line no-console
  console.log('MCP Server initialized');
  return 'production';
}

export async function startNexusMcpStdioServer(
  overrides?: Partial<NexusMcpServerConfig> | undefined
): Promise<NexusMcpController> {
  const envReadOnly =
    process.env['NEXUS_MCP_READ_ONLY']?.trim().toLowerCase() === 'false' ? false : true;
  const apiKey = overrides?.expectedApiKey ?? process.env['NEXUS_MCP_API_KEY'] ?? '';

  const controller = new NexusMcpController({
    apiBaseUrl:
      overrides?.apiBaseUrl ?? process.env['NEXUS_API_BASE_URL'] ?? 'http://localhost:3001/api/v1',
    expectedApiKey: apiKey,
    defaultApiKey: overrides?.defaultApiKey ?? (apiKey.length > 0 ? apiKey : undefined),
    readOnly: overrides?.readOnly ?? envReadOnly,
    dataProvider: overrides?.dataProvider,
    fetchImpl: overrides?.fetchImpl,
    onAuditLog: overrides?.onAuditLog,
  });

  const transport = new StdioServerTransport();
  await controller.getMcpServer().connect(transport);
  return controller;
}

const isCliEntry =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  typeof process.argv[1] === 'string' &&
  (process.argv[1].endsWith('apps\\mcp-server\\dist\\index.js') ||
    process.argv[1].endsWith('apps/mcp-server/dist/index.js') ||
    process.argv[1].endsWith('apps\\mcp-server\\src\\index.ts') ||
    process.argv[1].endsWith('apps/mcp-server/src/index.ts'));

if (isCliEntry) {
  void startNexusMcpStdioServer();
}
