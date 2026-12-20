import { Injectable } from '@nestjs/common';

import { ApprovalsStore } from './modules/approvals/approvals.store';
import { IncidentsStore, type IncidentRecord } from './modules/incidents/incidents.store';
import { UsersService } from './modules/users/users.service';

interface Snapshot {
  jobs: Pick<
    IncidentRecord,
    'id' | 'title' | 'status' | 'workflowTriggerStatus' | 'temporalRunId' | 'executionId'
  >[];
  pending: Array<{
    id: string;
    incidentId: string | null;
    action: string;
    reason: string;
    expiresAt: string;
    context: { system: string; evidence: readonly string[] };
  }>;
}
// Only the dashboard opts in. Resolve permissions against the current membership,
// and scope every read to the authenticated user's home workspace.
@Injectable()
export class SessionDashboard {
  constructor(
    private readonly users: UsersService,
    private readonly incidents: IncidentsStore,
    private readonly approvals: ApprovalsStore
  ) {}
  async read(organizationId: string, userId: string): Promise<Snapshot | undefined> {
    const { permissions } = await this.users.getUserPermissions(organizationId, userId);
    if (!permissions.includes('executions:read')) return undefined;
    const [jobs, pending] = await Promise.all([
      this.incidents.listIncidentsScoped(organizationId),
      this.approvals.listPendingApprovalsScoped(organizationId),
    ]);
    // Login is read-only. Normal polling still runs the expiry and escalation sweep.
    return {
      jobs: jobs.map(
        ({ id, title, status, workflowTriggerStatus, temporalRunId, executionId }) => ({
          id,
          title,
          status,
          workflowTriggerStatus,
          temporalRunId,
          executionId,
        })
      ),
      pending: pending
        .filter((a) => a.expiresAt.getTime() > Date.now())
        .map(({ id, incidentId, action, reason, expiresAt, context }) => ({
          id,
          incidentId,
          action,
          reason,
          expiresAt: expiresAt.toISOString(),
          context: { system: context.system, evidence: context.evidence },
        })),
    };
  }
}
