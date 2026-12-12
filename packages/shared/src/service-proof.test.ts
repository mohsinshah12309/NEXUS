import { generateKeyPairSync } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { issueServiceProof, verifyServiceProof } from './service-proof';
const pair = generateKeyPairSync('ed25519');
const signing = {
  SERVICE_SIGNING_KEY_ID: 'api-1',
  SERVICE_SIGNING_PRIVATE_KEY_PEM: pair.privateKey
    .export({ type: 'pkcs8', format: 'pem' })
    .toString(),
};
const trust = {
  SERVICE_TRUSTED_PUBLIC_KEYS_JSON: JSON.stringify({
    'api-1': pair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  }),
};
const scope = {
  organizationId: 'one',
  executionId: 'execution',
  incidentId: 'incident',
  title: 'title',
  affectedServices: ['api'],
};
describe('API to worker service identity', () => {
  it('verifies authentic context and supports durable retries within its lifetime', () => {
    const now = Date.now(),
      serviceProof = issueServiceProof(scope, signing, now);
    expect(() =>
      verifyServiceProof({ ...scope, serviceProof }, trust, now + 86400000)
    ).not.toThrow();
  });
  it.each([
    { organizationId: 'other' },
    { executionId: 'other' },
    { affectedServices: ['database'] },
    { title: 'tampered' },
    { agentId: 'other' },
  ])('rejects tampered execution attributes %j', (patch) => {
    const serviceProof = issueServiceProof(scope, signing);
    expect(() => verifyServiceProof({ ...scope, ...patch, serviceProof }, trust)).toThrow(
      'SERVICE_IDENTITY_DENIED'
    );
  });
  it('rejects expired, unknown-key, unsigned production and missing production signing identity', () => {
    const now = Date.now(),
      serviceProof = issueServiceProof(scope, signing, now);
    expect(() => verifyServiceProof({ ...scope, serviceProof }, trust, now + 7 * 86400000)).toThrow(
      'DENIED'
    );
    expect(() =>
      verifyServiceProof({ ...scope, serviceProof }, { SERVICE_TRUSTED_PUBLIC_KEYS_JSON: '{}' })
    ).toThrow('DENIED');
    expect(() => verifyServiceProof(scope, { NODE_ENV: 'production' })).toThrow('DENIED');
    expect(() => issueServiceProof(scope, { NODE_ENV: 'production' })).toThrow('not configured');
    expect(() => verifyServiceProof(scope, {})).not.toThrow();
  });
});
