import { describe, expect, it, vi } from 'vitest';

import {
  pluginMappings,
  runContainerSandbox,
  type DockerCommand,
} from './activities/container-sandbox';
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

it('binds plugin permissions and strips runtime on disable or uninstall', () => {
  const manifest = {
    organizationId: 'one',
    toolName: 'read-logs',
    permissions: ['tool:read-logs'],
    apiVersion: 1,
    version: '1.2.3',
  };
  const active = {
    ...manifest,
    state: 'enabled',
    runtime: { image: config.image, command: config.command },
  };
  const load = (value: unknown) => pluginMappings(JSON.stringify([value]));
  expect(load(active)[0]?.runtime?.image).toBe(config.image);
  for (const state of ['disabled', 'uninstalled']) {
    expect(load({ ...manifest, state })[0]?.runtime).toBeUndefined();
    expect(() => load({ ...active, state })).toThrow();
  }
  for (const change of [{ apiVersion: 2 }, { permissions: ['tool:write'] }, { version: 'latest' }])
    expect(() => load({ ...active, ...change })).toThrow();
});
