import { describe, expect, it } from 'vitest';

import { buildMongoConnectOptions } from './mongo';
import { buildPostgresPoolConfig, getPostgresConfigFromEnv } from './postgres';
import { getRedisConfigFromEnv } from './redis';
import { temporalTlsOptions } from './service-tls';

describe('verified service transport', () => {
  it('prevents PostgreSQL URI switches from replacing certificate verification', () => {
    for (const mode of ['require', 'verify-ca', 'verify-full', 'no-verify']) {
      const config = buildPostgresPoolConfig({
        connectionString: `postgresql://user:pass@db.example/nexus?sslmode=${mode}&uselibpqcompat=true`,
        sslCa: 'fixture-ca',
      });
      expect(config.ssl).toEqual({ rejectUnauthorized: true, ca: 'fixture-ca' });
      expect(config.connectionString).not.toContain('sslmode');
      expect(config.connectionString).not.toContain('uselibpqcompat');
    }
    expect(() =>
      getPostgresConfigFromEnv({
        DATABASE_URL: 'postgresql://db.example/nexus',
        NODE_ENV: 'production',
      })
    ).toThrow('requires verified TLS');
    expect(() =>
      buildPostgresPoolConfig({
        connectionString: 'postgresql://db.example/nexus?sslrootcert=/secret',
      })
    ).toThrow('explicit');
  });
  it('requires remote production Temporal TLS and validates complete workload credentials', () => {
    expect(temporalTlsOptions('localhost:7233', {})).toEqual({});
    expect(() => temporalTlsOptions('remote:7233', { NODE_ENV: 'production' })).toThrow(
      'requires TLS'
    );
    expect(temporalTlsOptions('remote:7233', { TEMPORAL_TLS: 'true' })).toEqual({ tls: {} });
    expect(() => temporalTlsOptions('remote', { TEMPORAL_TLS_CERT_PEM: 'certificate' })).toThrow(
      'both'
    );
    expect(() =>
      temporalTlsOptions('remote', { TEMPORAL_TLS: 'false', TEMPORAL_TLS_CA_PEM: 'CA' })
    ).toThrow('Conflicting');
    const result = temporalTlsOptions('remote', {
      TEMPORAL_TLS_CA_PEM: '-----BEGIN CERTIFICATE-----',
      TEMPORAL_TLS_CERT_PEM: '-----BEGIN CERTIFICATE-----',
      TEMPORAL_TLS_KEY_PEM: 'fixture PRIVATE KEY placeholder',
    });
    expect(result.tls?.clientCertPair?.key).toBeInstanceOf(Buffer);
  });
  it('selects verified Redis TLS and rejects insecure Mongo certificate settings', () => {
    expect(
      getRedisConfigFromEnv({ REDIS_URL: 'rediss://:password@cache.example:6380' })
    ).toMatchObject({ tls: true, host: 'cache.example', port: 6380 });
    expect(() =>
      getRedisConfigFromEnv({ REDIS_URL: 'redis://cache.example', NODE_ENV: 'production' })
    ).toThrow('requires TLS');
    expect(() =>
      buildMongoConnectOptions({
        uri: 'mongodb://localhost/nexus?tlsAllowInvalidCertificates=true',
      })
    ).toThrow('cannot be disabled');
  });
});
