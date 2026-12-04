/**
 * @nexus/cli - Config Persistence (~/.nexus/config.json) & Output Formatting Helpers
 * Phase 57: CLI Tool
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export interface NexusCliConfig {
  readonly baseUrl: string;
  readonly apiKey?: string | undefined;
  readonly accessToken?: string | undefined;
  readonly organizationId?: string | undefined;
  readonly defaultOutput: 'table' | 'json';
}

export const DEFAULT_CLI_CONFIG: NexusCliConfig = {
  baseUrl: 'http://localhost:3001/api/v1',
  defaultOutput: 'table',
};

export function getDefaultConfigPath(homeDir: string = os.homedir()): string {
  return path.join(homeDir, '.nexus', 'config.json');
}

export async function loadCliConfig(
  configPath: string = getDefaultConfigPath()
): Promise<NexusCliConfig> {
  try {
    const raw = await fs.readFile(configPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<NexusCliConfig>;
    return {
      baseUrl:
        typeof parsed.baseUrl === 'string' && parsed.baseUrl.length > 0
          ? parsed.baseUrl
          : DEFAULT_CLI_CONFIG.baseUrl,
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : undefined,
      accessToken: typeof parsed.accessToken === 'string' ? parsed.accessToken : undefined,
      organizationId: typeof parsed.organizationId === 'string' ? parsed.organizationId : undefined,
      defaultOutput: parsed.defaultOutput === 'json' ? 'json' : 'table',
    };
  } catch {
    return DEFAULT_CLI_CONFIG;
  }
}

export async function saveCliConfig(
  config: NexusCliConfig,
  configPath: string = getDefaultConfigPath()
): Promise<NexusCliConfig> {
  await fs.mkdir(path.dirname(configPath), { recursive: true });
  await fs.writeFile(configPath, JSON.stringify(config, null, 2), 'utf8');
  return config;
}

export function formatCliOutput(data: unknown, format: 'json' | 'table'): string {
  if (format === 'json') {
    return JSON.stringify(data, null, 2);
  }
  if (Array.isArray(data)) {
    if (data.length === 0) return '(empty)';
    const first = data[0];
    if (typeof first === 'object' && first !== null) {
      const keys = Object.keys(first as Record<string, unknown>);
      const header = keys.join(' | ');
      const sep = keys.map((k) => '-'.repeat(Math.max(3, k.length))).join('-|-');
      const rows = data.map((row) =>
        keys
          .map((k) => {
            const val = (row as Record<string, unknown>)[k];
            return val === null || val === undefined ? '' : String(val);
          })
          .join(' | ')
      );
      return [header, sep, ...rows].join('\n');
    }
    return data.map((item) => String(item)).join('\n');
  }
  if (typeof data === 'object' && data !== null) {
    return Object.entries(data as Record<string, unknown>)
      .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
      .join('\n');
  }
  return String(data);
}
