import { NexusNavShell } from '../components/layout/NexusNavShell';

export default function NotFound(): JSX.Element {
  return (
    <NexusNavShell currentRoute="dashboard">
      <section
        aria-label="Route not found"
        style={{
          border: '1px solid rgba(148, 163, 184, 0.25)',
          borderRadius: '0.75rem',
          padding: '2rem',
          background: '#11182c',
        }}
      >
        <h1>404 — NEXUS Route Not Found</h1>
        <p>The requested operations page or execution resource does not exist.</p>
        <p>
          <a href="/dashboard">Return to Operations Dashboard</a>
        </p>
      </section>
    </NexusNavShell>
  );
}
