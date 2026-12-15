import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, readdir, unlink, rmdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { expect, it } from 'vitest';

import { backupLocalDatabase, openBackup } from '@nexus/shared';
it.runIf(process.env['NEXUS_LOCAL_BACKUP_TEST'] === '1')(
  'encrypts and verifies real local PostgreSQL dumps and retains only completed backups',
  async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'nexus-backup-test-')),
      key = randomBytes(32).toString('hex');
    try {
      for (let i = 0; i < 3; i++) await backupLocalDatabase(directory, 'nexus_relational', key, 2);
      const files = await readdir(directory);
      expect(files).toHaveLength(2);
      for (const file of files) {
        expect(file.endsWith('.nxb')).toBe(true);
        const opened = openBackup(await readFile(path.join(directory, file), 'utf8'), key);
        expect(opened.dump.subarray(0, 5).toString()).toBe('PGDMP');
        expect(opened.meta.database).toBe('nexus_relational');
      }
    } finally {
      for (const file of await readdir(directory)) await unlink(path.join(directory, file));
      await rmdir(directory);
    }
  },
  90000
);
