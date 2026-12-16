import type { SloReport } from '@nexus/shared';
export class ReportCache<T> {
  private readonly entries = new Map<string, { expires: number; value: Promise<T> }>();
  invalidate(org: string): void {
    this.entries.delete(org);
  }
  async read(org: string, load: () => Promise<T>): Promise<T> {
    const now = performance.now();
    let entry = this.entries.get(org);
    if (!entry || entry.expires <= now) {
      this.invalidate(org);
      const oldest = this.entries.keys().next();
      if (this.entries.size >= 256 && !oldest.done) this.entries.delete(oldest.value);
      entry = { expires: now + 2000, value: load() };
      this.entries.set(org, entry);
    }
    try {
      return structuredClone(await entry.value);
    } catch (error) {
      if (this.entries.get(org) === entry) this.invalidate(org);
      throw error;
    }
  }
}
export const reports = new ReportCache<SloReport>();
