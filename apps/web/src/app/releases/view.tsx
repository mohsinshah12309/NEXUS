import { NexusNavShell } from '../../components/layout/NexusNavShell';
import { ReleaseEvidence } from '../../components/releases/ReleaseEvidence';

export default function ReleasesPage(): JSX.Element {
  return (
    <NexusNavShell currentRoute="releases">
      <ReleaseEvidence />
    </NexusNavShell>
  );
}
