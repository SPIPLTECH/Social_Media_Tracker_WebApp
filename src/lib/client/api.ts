"use client";

export class ClientApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

/** Fetch a JSON API route and unwrap the `{ success, data | error }` envelope. */
export async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const isForm = typeof FormData !== "undefined" && init?.body instanceof FormData;
  const res = await fetch(url, {
    ...init,
    headers: isForm ? init?.headers : { "Content-Type": "application/json", ...init?.headers },
    credentials: "same-origin",
  });
  if (res.status === 401 && typeof window !== "undefined" && !url.includes("/api/auth/login")) {
    window.location.href = `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
    throw new ClientApiError(401, "Your session has expired. Please sign in again.");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.success) {
    throw new ClientApiError(res.status, body?.error?.message ?? `Request failed (${res.status})`, body?.error?.code, body?.error?.details);
  }
  return body.data as T;
}

export function toQuery(params: Record<string, string | number | boolean | null | undefined>) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "" && v !== false) sp.set(k, String(v));
  return sp.toString();
}
