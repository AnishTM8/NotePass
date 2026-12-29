export default function HomePage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center p-8">
      <div className="max-w-md rounded-xl border border-slate-800 bg-slate-900 p-6 text-center shadow-lg">
        <h1 className="text-2xl font-semibold tracking-tight text-white">
          Notepass
        </h1>
        <p className="mt-2 text-sm text-slate-400">
          Milestone 1 foundation is running. Check{" "}
          <a
            href="/api/health"
            className="font-mono text-sky-400 underline hover:text-sky-300"
          >
            /api/health
          </a>{" "}
          for system status.
        </p>
      </div>
    </main>
  );
}
