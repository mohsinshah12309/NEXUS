import { describe, expect, it, vi } from 'vitest';

import { runContainerSandbox, type DockerCommand } from './activities/container-sandbox';
const config = {
  organizationId: 'one',
  toolName: 'read-logs',
  image: 'sha256:' + 'a'.repeat(64),
  command: ['/tool'],
  timeoutMs: 1000,
};
describe('container sandbox', () => {
  it('pins image and enforces fixed isolation flags while passing model data only through stdin', async () => {
    const docker = vi
      .fn<DockerCommand>()
      .mockResolvedValueOnce('container')
      .mockResolvedValueOnce('{"ok":true}')
      .mockResolvedValueOnce('removed');
    expect(
      await runContainerSandbox(config, { payload: '$(danger); --privileged' }, docker)
    ).toEqual({ ok: true });
    const args = docker.mock.calls[0]?.[0] ?? [];
    for (const flag of [
      '--pull=never',
      '--network=none',
      '--read-only',
      '--user=65532:65532',
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges',
      '--memory=128m',
      '--pids-limit=32',
    ])
      expect(args).toContain(flag);
    expect(args.join(' ')).not.toContain('danger');
    expect(docker.mock.calls[1]?.[1]).toContain('$(danger)');
    expect(docker.mock.calls[2]?.[0]).toEqual(['rm', '--force', args[2]]);
  });
  it('cleans up after timeout/output failure and rejects mutable images', async () => {
    const docker = vi
      .fn<DockerCommand>()
      .mockResolvedValueOnce('container')
      .mockRejectedValueOnce(new Error('deadline'))
      .mockResolvedValueOnce('removed');
    await expect(runContainerSandbox(config, {}, docker)).rejects.toThrow('deadline');
    expect(docker.mock.calls[2]?.[0]?.[0]).toBe('rm');
    await expect(
      runContainerSandbox({ ...config, image: 'image:latest' }, {}, docker)
    ).rejects.toThrow();
  });
});
