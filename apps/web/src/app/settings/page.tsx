/**
 * @nexus/web - Settings Route (/settings)
 * Phase 49: Frontend Next.js Initialization
 */

import { NexusNavShell } from '../../components/layout/NexusNavShell';
import { SettingsConsole } from '../../components/settings/SettingsConsole';

export default function SettingsPage(): JSX.Element {
  return (
    <NexusNavShell currentRoute="settings">
      <SettingsConsole organizationName="NEXUS Organization" />
    </NexusNavShell>
  );
}
