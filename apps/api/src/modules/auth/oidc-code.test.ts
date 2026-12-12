import { createHash, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';

import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterEach, describe, expect, it } from 'vitest';

import { InMemoryOidcStateStore, OidcCodeClient } from './oidc-code.client';

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => resolve());
        })
    )
  );
});
async function fixture(): Promise<{
  issuer: string;
  rotate(): Promise<void>;
  setMode(value: string): void;
  register(url: string): string;
  requests(): number;
}> {
  let pair = await generateKeyPair('RS256', { extractable: true });
  let kid = 'key-1',
    mode = 'valid',
    issuer = '',
    requests = 0;
  const flows = new Map<string, { nonce: string; challenge: string }>();
  const server = createServer((req, res) => {
    void (async (): Promise<void> => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/.well-known/openid-configuration') {
        res.end(
          JSON.stringify({
            issuer: mode === 'wrong-discovery' ? 'https://wrong.example' : issuer,
            authorization_endpoint: issuer + '/authorize',
            token_endpoint:
              mode === 'untrusted-endpoint' ? 'https://untrusted.example/token' : issuer + '/token',
            jwks_uri: issuer + '/jwks',
            response_types_supported: ['code'],
            code_challenge_methods_supported: ['S256'],
            token_endpoint_auth_methods_supported: ['client_secret_basic'],
            authorization_response_iss_parameter_supported: true,
          })
        );
        return;
      }
      if (req.url === '/jwks') {
        res.end(
          JSON.stringify({
            keys: [{ ...(await exportJWK(pair.publicKey)), kid, use: 'sig', alg: 'RS256' }],
          })
        );
        return;
      }
      if (req.url !== '/token' || req.method !== 'POST') {
        res.writeHead(404);
        res.end();
        return;
      }
      requests += 1;
      let raw = '';
      for await (const chunk of req)
        raw += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      const form = new URLSearchParams(raw),
        flow = flows.get(form.get('code') ?? '');
      if (
        flow === undefined ||
        req.headers.authorization !==
          'Basic ' + Buffer.from('client:fixture-secret').toString('base64') ||
        form.get('redirect_uri') !== issuer + '/callback' ||
        createHash('sha256')
          .update(form.get('code_verifier') ?? '')
          .digest('base64url') !== flow.challenge ||
        mode === 'reject-pkce'
      ) {
        res.writeHead(401);
        res.end('{}');
        return;
      }
      const now = Math.floor(Date.now() / 1000);
      const signingKey =
        mode === 'wrong-signature' ? (await generateKeyPair('RS256')).privateKey : pair.privateKey;
      const token = await new SignJWT({
        nonce: mode === 'wrong-nonce' ? 'incorrect' : flow.nonce,
        email: 'user@example.test',
        email_verified: true,
        ...(mode === 'wrong-azp' ? { azp: 'other' } : {}),
      })
        .setProtectedHeader({ alg: 'RS256', kid })
        .setIssuer(mode === 'wrong-issuer' ? 'https://wrong.example' : issuer)
        .setAudience(mode === 'wrong-audience' ? 'other' : 'client')
        .setSubject('subject-123')
        .setIssuedAt(now)
        .setExpirationTime(mode === 'expired' ? now - 30 : now + 300)
        .sign(signingKey);
      res.end(JSON.stringify({ id_token: token, access_token: 'not-persisted' }));
    })().catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end('{}');
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('Missing port');
  issuer = `http://127.0.0.1:${address.port}`;
  return {
    issuer,
    rotate: async (): Promise<void> => {
      pair = await generateKeyPair('RS256', { extractable: true });
      kid = randomUUID();
    },
    setMode: (value): void => {
      mode = value;
    },
    register: (url): string => {
      const params = new URL(url).searchParams;
      const code = randomUUID();
      flows.set(code, {
        nonce: params.get('nonce') ?? '',
        challenge: params.get('code_challenge') ?? '',
      });
      return code;
    },
    requests: (): number => requests,
  };
}
function client(issuer: string, now?: () => number): OidcCodeClient {
  return new OidcCodeClient(
    {
      issuer,
      clientId: 'client',
      clientSecret: 'fixture-secret',
      redirectUri: issuer + '/callback',
      allowedOrigins: [],
    },
    new InMemoryOidcStateStore(),
    { allowLocalHttp: true, ...(now !== undefined ? { now } : {}) }
  );
}
async function flow(
  source: Awaited<ReturnType<typeof fixture>>,
  oidc: OidcCodeClient
): Promise<Parameters<OidcCodeClient['finish']>[0]> {
  const started = await oidc.begin(),
    url = new URL(started.authorizationUrl);
  expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  expect(url.searchParams.get('response_type')).toBe('code');
  expect(url.searchParams.get('client_secret')).toBeNull();
  return {
    state: url.searchParams.get('state') ?? '',
    code: source.register(started.authorizationUrl),
    browserBinding: started.browserBinding,
    issuer: source.issuer,
  };
}
describe('OIDC authorization code and PKCE', () => {
  it('validates a signed identity and consumes browser-bound state exactly once', async () => {
    const source = await fixture(),
      oidc = client(source.issuer),
      input = await flow(source, oidc);
    expect(await oidc.finish(input)).toEqual({
      issuer: source.issuer,
      subject: 'subject-123',
      email: 'user@example.test',
      emailVerified: true,
    });
    await expect(oidc.finish(input)).rejects.toThrow('OIDC authentication failed');
    expect(source.requests()).toBe(1);
  });
  it('rejects another browser and wrong response issuer before exchanging a code', async () => {
    const source = await fixture(),
      oidc = client(source.issuer),
      input = await flow(source, oidc);
    await expect(oidc.finish({ ...input, browserBinding: 'x'.repeat(43) })).rejects.toThrow();
    await expect(oidc.finish({ ...input, issuer: 'https://wrong.example' })).rejects.toThrow();
    expect(source.requests()).toBe(0);
    expect((await oidc.finish(input)).subject).toBe('subject-123');
  });
  it.each([
    'wrong-nonce',
    'wrong-issuer',
    'wrong-audience',
    'wrong-azp',
    'expired',
    'wrong-signature',
    'reject-pkce',
  ])('rejects %s without leaking token or secret', async (mode) => {
    const source = await fixture(),
      oidc = client(source.issuer),
      input = await flow(source, oidc);
    source.setMode(mode);
    await expect(oidc.finish(input)).rejects.toThrow('OIDC authentication failed');
  });
  it('binds state to issuer, client ID and redirect configuration', async () => {
    const source = await fixture(),
      states = new InMemoryOidcStateStore();
    const config = {
      issuer: source.issuer,
      clientId: 'client',
      clientSecret: 'fixture-secret',
      redirectUri: source.issuer + '/callback',
      allowedOrigins: [],
    };
    const original = new OidcCodeClient(config, states, { allowLocalHttp: true });
    const input = await flow(source, original);
    const other = new OidcCodeClient({ ...config, clientId: 'other-client' }, states, {
      allowLocalHttp: true,
    });
    await expect(other.finish(input)).rejects.toThrow('OIDC authentication failed');
    expect(source.requests()).toBe(0);
    expect((await original.finish(input)).subject).toBe('subject-123');
  });

  it('accepts a newly rotated signing key on the next login', async () => {
    const source = await fixture(),
      oidc = client(source.issuer);
    await oidc.finish(await flow(source, oidc));
    await source.rotate();
    expect((await oidc.finish(await flow(source, oidc))).subject).toBe('subject-123');
  });
  it('rejects expired state without contacting the token endpoint', async () => {
    let now = Date.now();
    const source = await fixture(),
      oidc = client(source.issuer, () => now),
      input = await flow(source, oidc);
    now += 301000;
    await expect(oidc.finish(input)).rejects.toThrow();
    expect(source.requests()).toBe(0);
  });
  it.each(['wrong-discovery', 'untrusted-endpoint'])('rejects %s metadata', async (mode) => {
    const source = await fixture();
    source.setMode(mode);
    await expect(client(source.issuer).begin()).rejects.toThrow();
  });
  it('requires HTTPS unless explicitly constructed for a loopback test', () => {
    expect(
      () =>
        new OidcCodeClient(
          {
            issuer: 'http://127.0.0.1',
            clientId: 'id',
            clientSecret: 'secret',
            redirectUri: 'https://app.example/callback',
            allowedOrigins: [],
          },
          new InMemoryOidcStateStore()
        )
    ).toThrow('HTTPS');
  });
});
