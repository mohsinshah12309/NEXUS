import { afterEach, describe, expect, it, vi } from 'vitest';

import { redactSensitive, redactSensitiveText, safeLogJson } from './redaction';
afterEach(() => vi.unstubAllEnvs());
describe('PII redaction', () => {
  it('redacts nested secrets, email, phone and SSN without mutating source', () => {
    const input = {
      count: 2,
      nested: [
        {
          accessToken: 'private-token',
          message: 'person@example.test +1 (212) 555-1234 123-45-6789',
        },
      ],
    };
    const output = safeLogJson(input);
    for (const secret of ['private-token', 'person@example.test', '555-1234', '123-45-6789'])
      expect(output).not.toContain(secret);
    expect(input.nested[0]?.accessToken).toBe('private-token');
    expect(output).toContain('"count":2');
  });
  it('supports configured literals without executing regex and fails closed on invalid config', () => {
    expect(redactSensitiveText('record customer-123', ['customer-123'])).toBe(
      'record [REDACTED_CONFIGURED]'
    );
    vi.stubEnv('PII_REDACTION_LITERALS_JSON', 'invalid');
    expect(redactSensitiveText('sensitive')).toBe('[REDACTION_CONFIGURATION_INVALID]');
  });
  it('handles cycles and oversized payloads', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic['self'] = cyclic;
    expect(redactSensitive(cyclic)).toEqual({ self: '[CIRCULAR]' });
    expect(redactSensitiveText('a'.repeat(1000001))).toBe('[REDACTED_OVERSIZE]');
  });
});
