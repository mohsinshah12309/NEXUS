import { NexusNavShell } from '../components/layout/NexusNavShell';

export default function NotFound(): JSX.Element {
  return (
    <NexusNavShell currentRoute="dashboard">
      <section aria-label="Route not found" className="nx-card">
        <h1>404 — NEXUS Route Not Found</h1>
        <p className="nx-muted">
          The requested operations page or execution resource does not exist.
        </p>
        <p>
          <a href="/dashboard" className="nx-action-link">
            Return to Operations Dashboard
          </a>
        </p>
      </section>
    </NexusNavShell>
  );
}
