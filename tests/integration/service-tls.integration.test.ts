import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import tls from 'node:tls';

import { expect, it } from 'vitest';

import { buildPostgresPoolConfig } from '../../packages/shared/src/database/postgres';
import { TcpRedisClient } from '../../packages/shared/src/database/redis';

it('accepts a trusted TLS server and rejects unknown roots and wrong hostnames', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nexus-tls-'));
  const openssl = existsSync('C:/Program Files/Git/usr/bin/openssl.exe')
    ? 'C:/Program Files/Git/usr/bin/openssl.exe'
    : 'openssl';
  let server: tls.Server | undefined;
  try {
    const keyPath = join(directory, 'key.pem'),
      certPath = join(directory, 'cert.pem');
    execFileSync(
      openssl,
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        keyPath,
        '-out',
        certPath,
        '-days',
        '1',
        '-subj',
        '/CN=localhost',
        '-addext',
        'subjectAltName=DNS:localhost',
      ],
      { stdio: 'ignore' }
    );
    const key = await readFile(keyPath),
      cert = await readFile(certPath);
    server = tls.createServer({ key, cert }, (socket) => {
      socket.on('error', () => undefined);
      socket.on('data', () => socket.write('+PONG\r\n'));
    });
    server.on('tlsClientError', () => undefined);
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('Missing port');
    const port = address.port;
    const config = buildPostgresPoolConfig({
      connectionString: 'postgresql://localhost/nexus?sslmode=require',
      sslCa: cert.toString(),
    });
    if (typeof config.ssl !== 'object') throw new Error('Missing TLS options');
    const ssl = config.ssl;
    const connect = (servername: string, trusted: boolean): Promise<void> =>
      new Promise((resolve, reject) => {
        const socket = tls.connect(
          { ...ssl, host: '127.0.0.1', port, servername, ca: trusted ? cert : [] },
          () => {
            socket.destroy();
            resolve();
          }
        );
        socket.once('error', reject);
      });
    await expect(connect('localhost', true)).resolves.toBeUndefined();
    await expect(connect('localhost', false)).rejects.toThrow();
    await expect(connect('wrong.example', true)).rejects.toThrow();
    const redis = new TcpRedisClient({ host: 'localhost', port, tls: true, ca: cert.toString() });
    expect(await redis.ping()).toBe(true);
    await expect(
      new TcpRedisClient({ host: 'localhost', port, tls: true }).ping()
    ).rejects.toThrow();
  } finally {
    if (server !== undefined) await new Promise<void>((resolve) => server?.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
}, 30000);
