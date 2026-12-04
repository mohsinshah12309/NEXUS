export default function Loading(): JSX.Element {
  return (
    <main
      style={{ maxInlineSize: '72rem', marginInline: 'auto', padding: '1.5rem' }}
      aria-busy="true"
      aria-live="polite"
    >
      <div className="nx-card">
        <p style={{ color: 'var(--nx-accent-bright)', fontFamily: 'var(--nx-font-mono)' }}>
          Loading NEXUS operations workspace...
        </p>
      </div>
    </main>
  );
}
