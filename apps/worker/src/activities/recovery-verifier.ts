import { z } from 'zod';

export interface RecoveryEvidence {
  readonly status: 'healthy' | 'unhealthy' | 'unverified';
  readonly checks: readonly {
    readonly service: string;
    readonly status: 'healthy' | 'unhealthy' | 'unverified';
  }[];
}

export type RecoveryVerifier = (
  organizationId: string,
  services: readonly string[]
) => Promise<RecoveryEvidence>;

// Operator-controlled configuration only. Incident payloads must never supply URLs.
const TargetSchema = z.object({
  organizationId: z.string().min(1),
  service: z.string().min(1),
  url: z
    .string()
    .url()
    .refine((value) => {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password && !url.hash;
    }, 'Recovery targets require HTTPS without credentials or fragments'),
});

export function createRecoveryVerifier(
  rawTargets = '[]',
  request: typeof fetch = fetch
): RecoveryVerifier {
  const targets = z
    .array(TargetSchema)
    .max(1000)
    .parse(JSON.parse(rawTargets) as unknown);
  const keys = targets.map((t) => JSON.stringify([t.organizationId, t.service]));
  if (new Set(keys).size !== keys.length) throw new Error('Duplicate recovery target');

  return async (organizationId, services) => {
    const uniqueServices = [...new Set(services)];
    if (uniqueServices.length === 0 || uniqueServices.length > 20) {
      return { status: 'unverified', checks: [] };
    }
    const checks = await Promise.all(
      uniqueServices.map(async (service) => {
        const target = targets.find(
          (t) => t.organizationId === organizationId && t.service === service
        );
        if (!target) return { service, status: 'unverified' as const };
        try {
          const response = await request(target.url, {
            method: 'GET',
            redirect: 'error',
            signal: AbortSignal.timeout(5000),
            headers: { accept: 'application/json' },
          });
          // The configured endpoint must express readiness in its HTTP status.
          // Do not ingest response bodies or leak target URLs into evidence.
          await response.body?.cancel();
          return { service, status: response.ok ? ('healthy' as const) : ('unhealthy' as const) };
        } catch {
          return { service, status: 'unhealthy' as const };
        }
      })
    );
    const status = checks.some((c) => c.status === 'unhealthy')
      ? 'unhealthy'
      : checks.some((c) => c.status === 'unverified')
        ? 'unverified'
        : 'healthy';
    return { status, checks };
  };
}
