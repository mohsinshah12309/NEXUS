import { describe, expect, it, vi } from 'vitest';

import { isPublicEgressAddress, resolveEgressTarget } from './egress';
describe('default-deny tool egress', () => {
  it.each([
    '127.0.0.1',
    '10.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '192.168.1.1',
    '100.64.0.1',
    '0.0.0.0',
    '198.18.0.1',
    '224.0.0.1',
    '::1',
    '::ffff:127.0.0.1',
    'fc00::1',
    'fe80::1',
    '2001:db8::1',
    '2002:7f00:1::',
  ])('denies reserved/private %s', (address) => expect(isPublicEgressAddress(address)).toBe(false));
  it('allows public addresses and pins one validated DNS result', async () => {
    const resolver = vi.fn().mockResolvedValue([{ address: '8.8.8.8', family: 4 }]);
    const target = await resolveEgressTarget(
      'https://tool.example/path',
      ['https://tool.example'],
      resolver
    );
    expect(target.address).toBe('8.8.8.8');
    expect(resolver).toHaveBeenCalledTimes(1);
    expect(isPublicEgressAddress('2606:4700:4700::1111')).toBe(true);
  });
  it('rejects mixed DNS, unapproved origins, credentials, cleartext and encoded loopback', async () => {
    const resolver = vi.fn().mockResolvedValue([
      { address: '8.8.8.8', family: 4 },
      { address: '10.0.0.1', family: 4 },
    ]);
    await expect(
      resolveEgressTarget('https://tool.example', ['https://tool.example'], resolver)
    ).rejects.toThrow('EGRESS_DENIED');
    for (const value of [
      'https://other.example',
      'http://tool.example',
      'https://user:pass@tool.example',
      'https://2130706433',
      'https://0x7f000001',
    ]) {
      await expect(
        resolveEgressTarget(value, ['https://tool.example', 'https://127.0.0.1'], resolver)
      ).rejects.toThrow('EGRESS_DENIED');
    }
  });
});
