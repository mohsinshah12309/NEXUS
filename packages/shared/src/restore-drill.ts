import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

import { openBackup } from './backup';
async function docker(args: string[]): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile(
      'docker',
      ['exec', 'nexus-postgres', ...args],
      { timeout: 120000, maxBuffer: 1024 * 1024, windowsHide: true },
      (error, stdout) => {
        if (error !== null) reject(new Error('Local restore command failed'));
        else resolve(stdout);
      }
    )
  );
}
export interface RestoreDrillReport {
  readonly database: string;
  readonly capturedAt: string;
  readonly backupAgeMs: number;
  readonly restoreDurationMs: number;
  readonly restoredTables: number;
}
export async function restoreLocalDrill(
  raw: string,
  key: string,
  verify?: (database: string) => Promise<void>
): Promise<RestoreDrillReport> {
  const { meta, dump } = openBackup(raw, key);
  const target = 'nexus_restore_' + randomUUID().replaceAll('-', '');
  const started = performance.now();
  if (!/^nexus_restore_[a-f0-9]{32}$/.test(target)) throw new Error('Unsafe restore target');
  let created = false;
  try {
    await docker(['createdb', '--username=postgres', target]);
    created = true;
    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        'docker',
        [
          'exec',
          '-i',
          'nexus-postgres',
          'pg_restore',
          '--username=postgres',
          '--exit-on-error',
          '--no-owner',
          '--no-acl',
          '--dbname=' + target,
        ],
        { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'], timeout: 120000 }
      );
      child.stderr.on('data', () => undefined);
      child.on('error', () => reject(new Error('Restore process failed')));
      child.on('close', (code) => (code === 0 ? resolve() : reject(new Error('Restore failed'))));
      child.stdin.on('error', () => undefined);
      child.stdin.end(dump);
    });
    const tables = Number(
      (
        await docker([
          'psql',
          '--username=postgres',
          '--dbname=' + target,
          '--tuples-only',
          '--no-align',
          '--command',
          "SELECT count(*) FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog','information_schema') AND table_type='BASE TABLE'",
        ])
      ).trim()
    );
    if (!Number.isSafeInteger(tables) || tables < 1)
      throw new Error('Restore has no application tables');
    await verify?.(target);
    return {
      database: meta.database,
      capturedAt: meta.capturedAt,
      backupAgeMs: Math.max(0, Date.now() - Date.parse(meta.capturedAt)),
      restoreDurationMs: Math.round(performance.now() - started),
      restoredTables: tables,
    };
  } finally {
    if (created) {
      await docker(['dropdb', '--username=postgres', '--force', target]);
    }
  }
}
