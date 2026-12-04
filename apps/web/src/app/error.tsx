'use client';

export interface GlobalErrorProps {
  readonly error: Error & { readonly digest?: string | undefined };
  readonly reset: () => void;
}

export default function GlobalError({ error, reset }: GlobalErrorProps): JSX.Element {
  return (
    <main
      style={{
        maxInlineSize: '42rem',
        marginInline: 'auto',
        padding: '2rem 1.25rem',
      }}
      role="alert"
    >
      <section
        className="nx-card"
        style={{
          borderColor: 'var(--nx-danger-border)',
          borderInlineStart: '4px solid var(--nx-danger)',
        }}
      >
        <h1 style={{ margin: 0, fontSize: '1.25rem', color: 'var(--nx-danger)' }}>
          NEXUS UI Boundary Error
        </h1>
        <p className="nx-muted">{error.message}</p>
        <div>
          <button type="button" onClick={reset} className="nx-btn nx-btn-primary">
            Retry view
          </button>
        </div>
      </section>
    </main>
  );
}
