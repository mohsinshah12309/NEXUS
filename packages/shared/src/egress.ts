import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { isIP } from 'node:net';
import { Readable, Transform } from 'node:stream';

export function isPublicEgressAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const [a = 0, b = 0, c = 0] = address.split('.').map(Number);
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || (b === 88 && c === 99) || (b === 0 && (c === 0 || c === 2)))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  if (family === 6) {
    const normalized = address.toLowerCase();
    // Conservatively allow global unicast only; deny mapped/translation/tunnel/documentation ranges.
    return /^[23][0-9a-f]{3}:/.test(normalized) && !/^(2001:|2002:|3ffe:|3fff:)/.test(normalized);
  }
  return false;
}
export type EgressLookup = (
  hostname: string
) => Promise<readonly { address: string; family: number }[]>;
export async function resolveEgressTarget(
  raw: string,
  origins: readonly string[],
  resolver: EgressLookup = (hostname) => lookup(hostname, { all: true, verbatim: true })
): Promise<{ url: URL; address: string; family: number }> {
  const url = new URL(raw);
  if (
    url.protocol !== 'https:' ||
    url.username !== '' ||
    url.password !== '' ||
    url.hash !== '' ||
    !origins.includes(url.origin)
  )
    throw new Error('EGRESS_DENIED');
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const records =
    isIP(hostname) !== 0
      ? [{ address: hostname, family: isIP(hostname) }]
      : await resolver(hostname);
  const first = records[0];
  if (first === undefined || records.some((record) => !isPublicEgressAddress(record.address)))
    throw new Error('EGRESS_DENIED');
  return { url, address: first.address, family: first.family };
}
/** Resolve once, validate every answer, then pin the socket while retaining hostname TLS validation. */
export function createEgressFetch(origins: readonly string[]): typeof fetch {
  return async (input, init = {}): Promise<Response> => {
    const raw = input instanceof Request ? input.url : String(input);
    const { url, address, family } = await resolveEgressTarget(raw, origins);
    const headers = new Headers(
      init.headers ?? (input instanceof Request ? input.headers : undefined)
    );
    headers.set('accept-encoding', 'identity');
    headers.delete('host');
    headers.delete('connection');
    headers.delete('proxy-authorization');
    const body = init.body ?? (input instanceof Request ? await input.clone().text() : undefined);
    if (
      body !== undefined &&
      body !== null &&
      typeof body !== 'string' &&
      !(body instanceof URLSearchParams)
    )
      throw new Error('EGRESS_BODY_UNSUPPORTED');
    const deadline = AbortSignal.timeout(60000);
    const signal =
      init.signal === undefined || init.signal === null
        ? deadline
        : AbortSignal.any([init.signal, deadline]);
    return new Promise<Response>((resolve, reject) => {
      const req = request(
        url,
        {
          method: init.method ?? (input instanceof Request ? input.method : 'GET'),
          headers: Object.fromEntries(headers.entries()),
          rejectUnauthorized: true,
          minVersion: 'TLSv1.2',
          family,
          lookup: (_hostname, _options, callback): void => callback(null, address, family),
          signal,
        },
        (res) => {
          const status = res.statusCode ?? 502;
          if (status >= 300 && status < 400) {
            res.destroy();
            reject(new Error('EGRESS_REDIRECT_DENIED'));
            return;
          }
          let size = 0;
          const bounded = new Transform({
            transform(chunk: Buffer, _encoding, done): void {
              size += chunk.length;
              if (size > 1000000) {
                done(new Error('EGRESS_RESPONSE_TOO_LARGE'));
                res.destroy();
              } else done(null, chunk);
            },
          });
          res.on('error', (error) => bounded.destroy(error));
          res.pipe(bounded);
          const responseHeaders = new Headers();
          for (const [name, value] of Object.entries(res.headers)) {
            if (Array.isArray(value))
              for (const entry of value) responseHeaders.append(name, entry);
            else if (value !== undefined) responseHeaders.set(name, value);
          }
          if (status === 204 || status === 304 || init.method === 'HEAD') {
            res.resume();
            resolve(new Response(null, { status, headers: responseHeaders }));
          } else
            resolve(
              new Response(Readable.toWeb(bounded) as ConstructorParameters<typeof Response>[0], {
                status,
                headers: responseHeaders,
              })
            );
        }
      );
      req.on('error', () => reject(new Error('EGRESS_REQUEST_FAILED')));
      req.end(body === undefined || body === null ? undefined : String(body));
    });
  };
}
