import { setTimeout as delay } from 'node:timers/promises';

import { backupLocalDatabase } from '../packages/shared/src/backup';
async function main(): Promise<void> {
  const directory = process.env['BACKUP_DIRECTORY'],
    key = process.env['BACKUP_KEY_HEX'];
  if (directory === undefined || key === undefined)
    throw new Error('Set BACKUP_DIRECTORY and BACKUP_KEY_HEX');
  const signal = new AbortController();
  process.once('SIGINT', () => signal.abort());
  process.once('SIGTERM', () => signal.abort());
  const watch = process.argv.includes('--watch');
  do {
    let failed = false;
    for (const database of [
      'nexus_relational',
      'nexus_temporal',
      'nexus_temporal_visibility',
    ] as const) {
      try {
        await backupLocalDatabase(directory, database, key);
        process.stdout.write(
          JSON.stringify({ database, status: 'verified', at: new Date().toISOString() }) + '\n'
        );
      } catch {
        failed = true;
        process.stderr.write(
          JSON.stringify({ database, status: 'failed', at: new Date().toISOString() }) + '\n'
        );
      }
    }
    if (!watch) {
      if (failed) process.exitCode = 1;
      break;
    }
    await delay(6 * 60 * 60 * 1000, undefined, { signal: signal.signal }).catch(() => undefined);
  } while (!signal.signal.aborted);
}
void main().catch(() => {
  process.stderr.write('Backup job configuration failed\n');
  process.exitCode = 1;
});
