import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';

import { z } from 'zod';

export interface ServiceExecutionScope {
  prompt?: string | undefined;
  systemPrompt?: string | undefined;
  modelConfig?: unknown;
  responseFormat?: string | undefined;
  organizationId: string;
  executionId: string;
  incidentId?: string | undefined;
  agentId?: string | undefined;
  title?: string | undefined;
  description?: string | undefined;
  severity?: string | undefined;
  affectedServices?: readonly string[] | undefined;
  serviceProof?: string | undefined;
}
function digest(input: ServiceExecutionScope): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        input.organizationId,
        input.executionId,
        input.incidentId ?? null,
        input.agentId ?? null,
        input.title ?? null,
        input.description ?? null,
        input.severity ?? null,
        input.affectedServices ?? [],
        input.prompt ?? null,
        input.systemPrompt ?? null,
        input.modelConfig ?? null,
        input.responseFormat ?? null,
      ])
    )
    .digest('hex');
}
const Claims = z
  .object({
    version: z.literal(1),
    issuer: z.literal('nexus-api'),
    audience: z.literal('nexus-worker'),
    kid: z.string().min(1).max(100),
    scope: z.string().regex(/^[a-f0-9]{64}$/),
    issuedAt: z.number().int(),
    expiresAt: z.number().int(),
  })
  .strict();
export function issueServiceProof(
  input: ServiceExecutionScope,
  env: Readonly<Record<string, string | undefined>>,
  now = Date.now()
): string | undefined {
  const pem = env['SERVICE_SIGNING_PRIVATE_KEY_PEM'],
    kid = env['SERVICE_SIGNING_KEY_ID'];
  if (pem === undefined && kid === undefined && env['NODE_ENV'] !== 'production') return undefined;
  if (pem === undefined || kid === undefined)
    throw new Error('Service signing identity is not configured');
  const key = createPrivateKey(pem);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Service identity must use Ed25519');
  const claims = Claims.parse({
    version: 1,
    issuer: 'nexus-api',
    audience: 'nexus-worker',
    kid,
    scope: digest(input),
    issuedAt: now,
    expiresAt: now + 7 * 86400000,
  });
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return payload + '.' + sign(null, Buffer.from(payload), key).toString('base64url');
}
export function verifyServiceProof(
  input: ServiceExecutionScope,
  env: Readonly<Record<string, string | undefined>>,
  now = Date.now()
): void {
  const configured = env['SERVICE_TRUSTED_PUBLIC_KEYS_JSON'];
  if (
    configured === undefined &&
    env['NODE_ENV'] !== 'production' &&
    input.serviceProof === undefined
  )
    return;
  try {
    if (
      configured === undefined ||
      input.serviceProof === undefined ||
      input.serviceProof.length > 4096
    )
      throw new Error();
    const parts = input.serviceProof.split('.');
    const payload = parts[0],
      signature = parts[1];
    if (
      parts.length !== 2 ||
      payload === undefined ||
      signature === undefined ||
      !/^[A-Za-z0-9_-]+$/.test(payload) ||
      !/^[A-Za-z0-9_-]{86}$/.test(signature)
    )
      throw new Error();
    const claims = Claims.parse(
      JSON.parse(Buffer.from(payload, 'base64url').toString()) as unknown
    );
    const keys = z.record(z.string()).parse(JSON.parse(configured) as unknown),
      pem = keys[claims.kid];
    if (
      pem === undefined ||
      claims.expiresAt <= now ||
      claims.issuedAt > now + 30000 ||
      claims.expiresAt - claims.issuedAt > 7 * 86400000 ||
      claims.expiresAt <= claims.issuedAt ||
      claims.scope !== digest(input)
    )
      throw new Error();
    const key = createPublicKey(pem);
    if (
      key.asymmetricKeyType !== 'ed25519' ||
      !verify(null, Buffer.from(payload), key, Buffer.from(signature, 'base64url'))
    )
      throw new Error();
  } catch {
    throw new Error('SERVICE_IDENTITY_DENIED');
  }
}
