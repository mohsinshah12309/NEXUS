/**
 * @nexus/web - Executive Operations Dashboard Route (/dashboard)
 * Phase 50: Operations Dashboard UI
 */

import { LiveIncidents } from '../../components/dashboard/LiveIncidents';
import { NexusNavShell } from '../../components/layout/NexusNavShell';

export default function DashboardPage(): JSX.Element {
  return (
    <NexusNavShell currentRoute="dashboard" organizationName="NEXUS Organization">
      <LiveIncidents dashboard />
    </NexusNavShell>
  );
}
