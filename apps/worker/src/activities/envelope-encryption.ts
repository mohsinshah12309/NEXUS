import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

import { z } from 'zod';

const Block = z
  .object({
    iv: z.string().regex(/^[a-f0-9]{24}$/),
    tag: z.string().regex(/^[a-f0-9]{32}$/),
    data: z
      .string()
      .regex(/^[a-f0-9]*$/)
      .max(131072),
  })
  .strict();
const Envelope = z
  .object({
    version: z.literal(1),
    keyId: z.string().min(1).max(100),
    wrapped: Block,
    payload: Block,
  })
  .strict();
export type EncryptedEnvelope = z.infer<typeof Envelope>;
export interface EncryptionKeyring {
  activeKeyId: string;
  keys: Readonly<Record<string, string>>;
}
function master(ring: EncryptionKeyring, id: string): Buffer {
  const value = ring.keys[id];
  if (value === undefined || !/^[a-fA-F0-9]{64}$/.test(value))
    throw new Error('ENCRYPTION_KEY_UNAVAILABLE');
  return Buffer.from(value, 'hex');
}
function seal(value: Buffer, key: Buffer, context: string): z.infer<typeof Block> {
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(context));
  const encrypted = Buffer.concat([cipher.update(value), cipher.final()]);
  return {
    iv: iv.toString('hex'),
    data: encrypted.toString('hex'),
    tag: cipher.getAuthTag().toString('hex'),
  };
}
function open(block: z.infer<typeof Block>, key: Buffer, context: string): Buffer {
  const cipher = createDecipheriv('aes-256-gcm', key, Buffer.from(block.iv, 'hex'));
  cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(Buffer.from(block.tag, 'hex'));
  return Buffer.concat([cipher.update(Buffer.from(block.data, 'hex')), cipher.final()]);
}
export function encryptSecret(
  value: string,
  context: string,
  ring: EncryptionKeyring
): EncryptedEnvelope {
  if (Buffer.byteLength(value) > 32768 || context.length === 0)
    throw new Error('ENCRYPTION_INPUT_INVALID');
  const dataKey = randomBytes(32),
    key = master(ring, ring.activeKeyId);
  try {
    return {
      version: 1,
      keyId: ring.activeKeyId,
      wrapped: seal(dataKey, key, JSON.stringify(['nexus-key-v1', context, ring.activeKeyId])),
      payload: seal(Buffer.from(value), dataKey, JSON.stringify(['nexus-payload-v1', context])),
    };
  } finally {
    dataKey.fill(0);
    key.fill(0);
  }
}
export function decryptSecret(raw: unknown, context: string, ring: EncryptionKeyring): string {
  let key: Buffer | undefined, dataKey: Buffer | undefined;
  try {
    const envelope = Envelope.parse(raw);
    key = master(ring, envelope.keyId);
    dataKey = open(
      envelope.wrapped,
      key,
      JSON.stringify(['nexus-key-v1', context, envelope.keyId])
    );
    if (dataKey.length !== 32) throw new Error();
    return open(envelope.payload, dataKey, JSON.stringify(['nexus-payload-v1', context])).toString(
      'utf8'
    );
  } catch {
    throw new Error('DECRYPTION_FAILED');
  } finally {
    key?.fill(0);
    dataKey?.fill(0);
  }
}
export function rotateSecret(
  raw: unknown,
  context: string,
  ring: EncryptionKeyring
): EncryptedEnvelope {
  return encryptSecret(decryptSecret(raw, context, ring), context, ring);
}
