'use client';

export interface GlobalErrorProps {
  readonly error: Error & { readonly digest?: string | undefined };
  readonly reset: () => void;
}

export default function GlobalError({ error, reset }: GlobalErrorProps): JSX.Element {
  return (
    <main className="mx-auto max-w-2xl p-8" role="alert">
      <section className="rounded-xl border border-rose-500/40 bg-slate-900 p-6">
        <h1 className="text-xl font-bold text-rose-300">NEXUS UI Boundary Error</h1>
        <p className="mt-2 text-sm text-slate-300">{error.message}</p>
        <button
          type="button"
          onClick={reset}
          className="mt-4 min-h-[44px] rounded-lg border border-sky-400 bg-sky-500/20 px-4 py-2 font-semibold text-white"
        >
          Retry view
        </button>
      </section>
    </main>
  );
}
