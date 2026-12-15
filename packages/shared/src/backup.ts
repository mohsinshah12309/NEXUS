import { execFile } from 'node:child_process';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { z } from 'zod';
const MAX_DUMP = 32 * 1024 * 1024;
const Meta = z
  .object({
    version: z.literal(1),
    database: z.enum(['nexus_relational', 'nexus_temporal', 'nexus_temporal_visibility']),
    capturedAt: z.string().datetime(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
const Archive = z
  .object({
    meta: Meta,
    iv: z.string().regex(/^[a-f0-9]{24}$/),
    tag: z.string().regex(/^[a-f0-9]{32}$/),
    ciphertext: z.string().max(Math.ceil(MAX_DUMP / 3) * 4),
  })
  .strict();
export type BackupDatabase = z.infer<typeof Meta>['database'];
function keyBytes(key: string): Buffer {
  if (!/^[a-f0-9]{64}$/i.test(key))
    throw new Error('BACKUP_KEY_HEX must contain exactly 32 random bytes');
  return Buffer.from(key, 'hex');
}
export function sealBackup(
  dump: Buffer,
  database: BackupDatabase,
  key: string,
  capturedAt = new Date().toISOString()
): string {
  if (dump.length > MAX_DUMP || dump.length === 0)
    throw new Error('Backup size outside supported bounds');
  const meta = Meta.parse({
      version: 1,
      database,
      capturedAt,
      sha256: createHash('sha256').update(dump).digest('hex'),
    }),
    iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyBytes(key), iv);
  cipher.setAAD(Buffer.from(JSON.stringify(meta)));
  const encrypted = Buffer.concat([cipher.update(dump), cipher.final()]);
  return JSON.stringify({
    meta,
    iv: iv.toString('hex'),
    tag: cipher.getAuthTag().toString('hex'),
    ciphertext: encrypted.toString('base64'),
  });
}
export function openBackup(raw: string, key: string): { meta: z.infer<typeof Meta>; dump: Buffer } {
  if (raw.length > MAX_DUMP * 2) throw new Error('Backup archive too large');
  const archive = Archive.parse(JSON.parse(raw));
  const cipher = createDecipheriv('aes-256-gcm', keyBytes(key), Buffer.from(archive.iv, 'hex'));
  cipher.setAAD(Buffer.from(JSON.stringify(archive.meta)));
  cipher.setAuthTag(Buffer.from(archive.tag, 'hex'));
  const dump = Buffer.concat([
    cipher.update(Buffer.from(archive.ciphertext, 'base64')),
    cipher.final(),
  ]);
  if (createHash('sha256').update(dump).digest('hex') !== archive.meta.sha256)
    throw new Error('Backup integrity mismatch');
  return { meta: archive.meta, dump };
}
export async function dumpLocalDatabase(database: BackupDatabase): Promise<Buffer> {
  Meta.shape.database.parse(database);
  return new Promise((resolve, reject) => {
    execFile(
      'docker',
      [
        'exec',
        'nexus-postgres',
        'pg_dump',
        '--username=postgres',
        '--format=custom',
        '--no-owner',
        '--no-acl',
        '--dbname=' + database,
      ],
      { encoding: 'buffer', maxBuffer: MAX_DUMP, timeout: 120000, windowsHide: true },
      (error, stdout) => {
        if (error !== null) reject(new Error('Local PostgreSQL backup command failed'));
        else resolve(stdout);
      }
    );
  });
}
export async function backupLocalDatabase(
  directory: string,
  database: BackupDatabase,
  key: string,
  keep = 7
): Promise<string> {
  keyBytes(key);
  z.number().int().min(1).max(100).parse(keep);
  const root = path.resolve(directory);
  await mkdir(root, { recursive: true, mode: 0o700 });
  const capturedAt = new Date().toISOString();
  const dump = await dumpLocalDatabase(database);
  const raw = sealBackup(dump, database, key, capturedAt);
  const filename = `nexus-${database}-${Date.now()}-${randomUUID()}.nxb`,
    destination = path.join(root, filename),
    temporary = destination + '.partial';
  try {
    await writeFile(temporary, raw, { flag: 'wx', mode: 0o600 });
    openBackup(await readFile(temporary, 'utf8'), key);
    await rename(temporary, destination);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
  const pattern = new RegExp('^nexus-' + database + '-[0-9]{13}-[a-f0-9-]{36}\\.nxb$');
  const files = (await readdir(root, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && pattern.test(entry.name))
    .map((entry) => entry.name)
    .sort()
    .reverse();
  for (const old of files.slice(keep)) {
    const target = path.resolve(root, old);
    if (path.dirname(target) !== root) throw new Error('Invalid retention target');
    await unlink(target);
  }
  return destination;
}
