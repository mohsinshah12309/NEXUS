import { readFile, stat } from 'node:fs/promises';

import { restoreLocalDrill } from '../packages/shared/src/restore-drill';
async function main(): Promise<void> {
  const file = process.argv[2],
    key = process.env['BACKUP_KEY_HEX'];
  if (file === undefined || key === undefined) throw new Error('Missing archive or backup key');
  if ((await stat(file)).size > 64 * 1024 * 1024) throw new Error('Archive too large');
  const result = await restoreLocalDrill(await readFile(file, 'utf8'), key);
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}
void main().catch(() => {
  process.stderr.write('Restore drill failed; no production database was selected\n');
  process.exitCode = 1;
});
