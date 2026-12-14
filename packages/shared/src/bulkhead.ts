import { z } from 'zod';
export const BulkheadOptionsSchema = z
  .object({
    perTenant: z.number().int().min(1).max(100).default(2),
    llm: z.number().int().min(1).max(100).default(4),
    tool: z.number().int().min(1).max(100).default(4),
  })
  .strict();
export type BulkheadWorkload = 'llm' | 'tool';
export class BulkheadFullError extends Error {
  constructor() {
    super('Dependency concurrency capacity exhausted');
  }
}
export class BulkheadCancelledError extends Error {
  constructor() {
    super('Dependency call canceled before admission');
  }
}
export class Bulkhead {
  private readonly limits: z.infer<typeof BulkheadOptionsSchema>;
  private readonly tenants = new Map<string, number>();
  private readonly workloads: Record<BulkheadWorkload, number> = { llm: 0, tool: 0 };
  constructor(options: unknown = {}) {
    this.limits = BulkheadOptionsSchema.parse(options);
  }
  snapshot(): { readonly llm: number; readonly tool: number; readonly tenants: number } {
    return { ...this.workloads, tenants: this.tenants.size };
  }
  async run<T>(
    tenant: string,
    workload: BulkheadWorkload,
    operation: () => Promise<T>,
    signal?: AbortSignal
  ): Promise<T> {
    z.string().min(1).max(200).parse(tenant);
    if (signal?.aborted === true) throw new BulkheadCancelledError();
    const current = this.tenants.get(tenant) ?? 0;
    if (current >= this.limits.perTenant || this.workloads[workload] >= this.limits[workload])
      throw new BulkheadFullError();
    this.tenants.set(tenant, current + 1);
    this.workloads[workload]++;
    try {
      return await operation();
    } finally {
      this.workloads[workload]--;
      const remaining = (this.tenants.get(tenant) ?? 1) - 1;
      if (remaining === 0) this.tenants.delete(tenant);
      else this.tenants.set(tenant, remaining);
    }
  }
}
