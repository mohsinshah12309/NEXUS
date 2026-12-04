export default function Loading(): JSX.Element {
  return (
    <main className="mx-auto max-w-6xl p-6" aria-busy="true" aria-live="polite">
      <div className="rounded-xl border border-slate-700/60 bg-slate-900/70 p-6">
        <p className="text-sm font-medium text-sky-300">Loading NEXUS operations workspace...</p>
      </div>
    </main>
  );
}
