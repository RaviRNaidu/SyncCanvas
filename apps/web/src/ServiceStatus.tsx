import { Activity, Database, Layers, RefreshCw, Server } from "lucide-react";
import { useEffect, useState } from "react";
import { HEALTH_PATH, HealthResponseSchema } from "@synccanvas/shared";
import type { HealthResponse, ServiceStatus } from "@synccanvas/shared";

const services = [
  { key: "postgres", label: "PostgreSQL", icon: Database },
  { key: "redis", label: "Redis", icon: Server },
] as const;

const serviceLabel: Record<ServiceStatus | "unknown", string> = {
  up: "Available",
  down: "Unavailable",
  unknown: "Unknown",
};

export function ServiceStatusPage() {
  const [attempt, setAttempt] = useState(0);
  const [health, setHealth] = useState<HealthResponse | "unreachable" | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function loadHealth() {
      try {
        const response = await fetch(HEALTH_PATH, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5_000)]),
        });
        if (response.status !== 200 && response.status !== 503) {
          throw new Error("Unexpected readiness status");
        }
        const result = HealthResponseSchema.parse(await response.json());
        if (!controller.signal.aborted) setHealth(result);
      } catch {
        if (!controller.signal.aborted) setHealth("unreachable");
      }
    }
    void loadHealth();
    return () => controller.abort();
  }, [attempt]);

  const checks = health && health !== "unreachable" ? health.checks : undefined;
  const message = health === null
    ? "Checking services"
    : health === "unreachable"
      ? "The API health check could not be reached"
      : health.status === "ready" ? "All services ready" : "Some services are unavailable";

  return (
    <div className="mx-auto flex min-h-dvh max-w-5xl flex-col px-6 sm:px-10">
      <header className="flex items-center gap-3 border-b border-slate-800 py-6 text-lg font-semibold tracking-tight">
        <span className="rounded-lg bg-sky-400/10 p-2 text-sky-300">
          <Layers size={20} aria-hidden="true" />
        </span>
        SyncCanvas
      </header>
      <main className="mx-auto w-full max-w-xl flex-1 py-16 sm:py-24">
        <h1 className="mb-6 text-4xl font-semibold tracking-tight">Service status</h1>
        <section aria-label="Infrastructure readiness" className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 p-5">
            <p role="status" className="flex items-center gap-3 text-sm font-medium">
              <Activity size={18} className="shrink-0 text-sky-300" aria-hidden="true" />
              {message}
            </p>
            <button
              type="button"
              disabled={health === null}
              onClick={() => {
                setHealth(null);
                setAttempt((previous) => previous + 1);
              }}
              className="flex items-center gap-2 rounded-md border border-slate-700 px-3 py-2 text-sm hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-sky-300 disabled:opacity-50"
            >
              <RefreshCw size={14} aria-hidden="true" />
              Refresh
            </button>
          </div>
          <dl className="divide-y divide-slate-800">
            {services.map(({ key, label, icon: Icon }) => {
              const status = checks?.[key] ?? "unknown";
              return (
                <div key={key} className="flex items-center justify-between gap-3 px-5 py-4 text-sm">
                  <dt className="flex items-center gap-3">
                    <Icon size={17} className="text-slate-400" aria-hidden="true" />
                    {label}
                  </dt>
                  <dd className={status === "up" ? "text-emerald-300" : status === "down" ? "text-rose-300" : "text-slate-400"}>
                    {serviceLabel[status]}
                  </dd>
                </div>
              );
            })}
          </dl>
        </section>
      </main>
    </div>
  );
}
