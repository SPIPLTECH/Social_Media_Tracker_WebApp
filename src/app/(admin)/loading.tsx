/** Shown instantly while an admin page loads, so navigation never feels stuck. */
export default function AdminLoading() {
  return (
    <div className="animate-pulse space-y-5" aria-busy="true" aria-label="Loading">
      <div className="h-8 w-56 rounded-lg bg-slate-200/70" />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="glass h-24 rounded-2xl" />
        ))}
      </div>
      <div className="glass h-64 rounded-2xl" />
      <div className="glass h-80 rounded-2xl" />
    </div>
  );
}
