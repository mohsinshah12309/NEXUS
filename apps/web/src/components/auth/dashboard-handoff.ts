export type Incident = {
  id: string;
  title: string;
  status: string;
  workflowTriggerStatus: string;
  executionId?: string | null;
  temporalRunId: string | null;
};
export type Approval = {
  id: string;
  action: string;
  reason: string;
  incidentId: string | null;
  expiresAt: string;
  context: { evidence: string[]; system: string };
};

type Snapshot = { jobs: Incident[]; pending: Approval[] };
let latest: { token: string; data: Snapshot; expires: number } | undefined;
export function offerDashboard(token: string, data?: Snapshot): void {
  latest =
    data && Array.isArray(data.jobs) && Array.isArray(data.pending)
      ? { token, data, expires: Date.now() + 5000 }
      : undefined;
}
export function takeDashboard(token: string): Snapshot | undefined {
  const entry = latest;
  latest = undefined;
  return entry && entry.token === token && entry.expires > Date.now() ? entry.data : undefined;
}
