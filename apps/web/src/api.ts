import { useEffect, useState } from "react";

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly fields?: Record<string, string[]>) {
    super(message);
  }
}

export async function api<T>(path: string, options: {
  method?: "POST" | "PATCH" | "DELETE";
  body?: object;
  signal?: AbortSignal;
} = {}): Promise<T> {
  const response = await fetch(`/api/v1${path}`, {
    method: options.method,
    signal: options.signal,
    credentials: "same-origin",
    headers: options.body ? { "Content-Type": "application/json" } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  if (response.status === 204) return undefined as T;
  const result = await response.json().catch(() => null);
  if (!response.ok || result === null) {
    throw new ApiError(response.status, result?.error?.message ?? "Unable to reach SyncCanvas. Try again.", result?.error?.fields);
  }
  return result as T;
}

export function errorMessage(error: unknown) {
  return error instanceof ApiError ? error.message : "Unable to reach SyncCanvas. Try again.";
}

export function useResource<T>(path: string | null) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ path: string; attempt: number; data?: T; error?: unknown }>();

  useEffect(() => {
    if (path === null) return;
    const controller = new AbortController();
    void api<T>(path, { signal: controller.signal }).then(
      (data) => { if (!controller.signal.aborted) setState({ path, attempt, data }); },
      (error: unknown) => { if (!controller.signal.aborted) setState({ path, attempt, error }); },
    );
    return () => controller.abort();
  }, [path, attempt]);

  const current = state?.path === path && state.attempt === attempt ? state : undefined;
  return {
    data: current?.data,
    error: current?.error,
    loading: path !== null && !current,
    reload: () => setAttempt((previous) => previous + 1),
    replace: (data: T) => { if (path !== null) setState({ path, attempt, data }); },
  };
}
