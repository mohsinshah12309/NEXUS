import { randomBytes } from 'node:crypto';

import { expect, it } from 'vitest';

import { sealBackup, openBackup } from './backup';
it('authenticates backup data and metadata and rejects wrong keys', () => {
  const key = randomBytes(32).toString('hex'),
    dump = Buffer.from('private database dump');
  const raw = sealBackup(dump, 'nexus_relational', key);
  expect(raw).not.toContain(dump.toString());
  expect(openBackup(raw, key).dump).toEqual(dump);
  expect(() => openBackup(raw, randomBytes(32).toString('hex'))).toThrow();
  expect(() => openBackup(raw.replace('nexus_relational', 'nexus_temporal'), key)).toThrow();
  const archive = JSON.parse(raw) as { tag: string };
  archive.tag = '0'.repeat(32);
  expect(() => openBackup(JSON.stringify(archive), key)).toThrow();
  expect(() => sealBackup(dump, 'nexus_relational', 'bad')).toThrow();
});
