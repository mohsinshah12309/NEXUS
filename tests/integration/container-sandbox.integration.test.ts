import { execFileSync } from 'node:child_process';

import { expect, it } from 'vitest';

import { runContainerSandbox } from '../../apps/worker/src/activities/container-sandbox';

it.runIf(process.env['NEXUS_LOCAL_DOCKER_TEST'] === '1')(
  'runs non-root with read-only root and kills timed-out containers',
  async () => {
    const image = execFileSync(
      'docker',
      ['image', 'inspect', 'redis:7-alpine', '--format', '{{.Id}}'],
      { encoding: 'utf8' }
    ).trim();
    const config = {
      organizationId: 'one',
      toolName: 'fixture',
      image,
      timeoutMs: 10000,
      command: [
        '/bin/sh',
        '-c',
        String.raw`test "$(id -u)" = "65532" && ! touch /nexus-write-test 2>/dev/null && test "$(cat /proc/self/status | sed -n "s/^CapEff:[[:space:]]*//p")" = "0000000000000000" && printf '%s' '{"isolated":true}'`,
      ],
    };
    expect(await runContainerSandbox(config, {})).toEqual({ isolated: true });
    await expect(
      runContainerSandbox({ ...config, timeoutMs: 200, command: ['/bin/sh', '-c', 'sleep 30'] }, {})
    ).rejects.toThrow('SANDBOX_EXECUTION_FAILED');
    const remaining = execFileSync(
      'docker',
      ['ps', '-a', '--filter', 'name=nexus-sandbox-', '--format', '{{.Names}}'],
      { encoding: 'utf8' }
    );
    expect(remaining.trim()).toBe('');
  },
  60000
);
