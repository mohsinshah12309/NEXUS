import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';

import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ lookup: vi.fn(), request: vi.fn() }));
vi.mock('node:dns/promises', () => ({ lookup: mocks.lookup }));
vi.mock('node:https', () => ({ request: mocks.request }));
import { createEgressFetch } from './egress';

beforeEach(() => {
  mocks.lookup.mockReset().mockResolvedValue([{ address: '8.8.8.8', family: 4 }]);
  mocks.request.mockReset();
});
function transport(status: number, body: string): void {
  mocks.request.mockImplementation(
    (
      _url: URL,
      _options: unknown,
      callback: (res: Readable & { statusCode: number; headers: Record<string, string> }) => void
    ) => {
      const req = new EventEmitter() as EventEmitter & { end(): void };
      req.end = (): void => {
        callback(
          Object.assign(Readable.from([Buffer.from(body)]), {
            statusCode: status,
            headers: { 'content-type': 'application/json' },
          })
        );
      };
      return req;
    }
  );
}
it('pins the checked IP, retains certificate verification, and strips caller Host overrides', async () => {
  transport(200, '{"ok":true}');
  const response = await createEgressFetch(['https://tool.example'])('https://tool.example/path', {
    headers: { Host: 'private.internal', Authorization: 'Bearer fixture' },
  });
  expect(await response.json()).toEqual({ ok: true });
  const options = mocks.request.mock.calls[0]?.[1] as {
    rejectUnauthorized: boolean;
    family: number;
    headers: Record<string, string>;
    lookup(
      host: string,
      opts: unknown,
      cb: (error: unknown, ip: string, family: number) => void
    ): void;
  };
  expect(options.rejectUnauthorized).toBe(true);
  expect(options.family).toBe(4);
  expect(options.headers['host']).toBeUndefined();
  const callback = vi.fn();
  options.lookup('rebound.example', {}, callback);
  expect(callback).toHaveBeenCalledWith(null, '8.8.8.8', 4);
  expect(mocks.lookup).toHaveBeenCalledTimes(1);
});
it('rejects redirect responses without a second request', async () => {
  transport(302, '');
  await expect(createEgressFetch(['https://tool.example'])('https://tool.example')).rejects.toThrow(
    'EGRESS_REDIRECT_DENIED'
  );
  expect(mocks.request).toHaveBeenCalledTimes(1);
});
it('never opens a socket for a private DNS answer', async () => {
  mocks.lookup.mockResolvedValue([{ address: '169.254.169.254', family: 4 }]);
  await expect(createEgressFetch(['https://tool.example'])('https://tool.example')).rejects.toThrow(
    'EGRESS_DENIED'
  );
  expect(mocks.request).not.toHaveBeenCalled();
});
