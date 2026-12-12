export interface TemporalTlsOptions {
  tls?: { serverRootCACertificate?: Buffer; clientCertPair?: { crt: Buffer; key: Buffer } };
}
export function temporalTlsOptions(
  address: string,
  env: Readonly<Record<string, string | undefined>> = process.env
): TemporalTlsOptions {
  const ca = env['TEMPORAL_TLS_CA_PEM'],
    crt = env['TEMPORAL_TLS_CERT_PEM'],
    key = env['TEMPORAL_TLS_KEY_PEM'];
  const flag = env['TEMPORAL_TLS'];
  if (flag !== undefined && !['true', 'false'].includes(flag))
    throw new Error('Invalid TEMPORAL_TLS flag');
  if ((crt === undefined) !== (key === undefined))
    throw new Error('Temporal TLS requires both client certificate and private key');
  const enabled = flag === 'true' || ca !== undefined || crt !== undefined;
  if (flag === 'false' && enabled) throw new Error('Conflicting Temporal TLS configuration');
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(address);
  if (!enabled && env['NODE_ENV'] === 'production' && !local)
    throw new Error('Remote production Temporal requires TLS');
  if (!enabled) return {};
  if (ca !== undefined && !ca.includes('BEGIN CERTIFICATE'))
    throw new Error('Invalid Temporal CA certificate');
  if (crt !== undefined && !crt.includes('BEGIN CERTIFICATE'))
    throw new Error('Invalid Temporal client certificate');
  if (key !== undefined && !key.includes('PRIVATE KEY'))
    throw new Error('Invalid Temporal client key');
  return {
    tls: {
      ...(ca === undefined ? {} : { serverRootCACertificate: Buffer.from(ca) }),
      ...(crt === undefined || key === undefined
        ? {}
        : { clientCertPair: { crt: Buffer.from(crt), key: Buffer.from(key) } }),
    },
  };
}
