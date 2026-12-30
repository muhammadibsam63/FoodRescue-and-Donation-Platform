// Instant skeleton while the dashboard route loads — navigation must feel
// immediate even when the server instance is cold.
export default function DashboardLoading() {
  return (
    <div aria-busy="true" aria-label="Loading dashboard">
      <div className="skeleton h-9 w-64 max-w-full" />
      <div className="skeleton mt-3 h-4 w-96 max-w-full" />
      <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="card p-5">
            <div className="skeleton h-10 w-10 rounded-xl" />
            <div className="skeleton mt-4 h-8 w-20" />
            <div className="skeleton mt-2 h-4 w-32" />
          </div>
        ))}
      </div>
      <div className="card mt-5 p-6">
        <div className="skeleton h-64 w-full" />
      </div>
    </div>
  );
}
