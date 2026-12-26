/**
 * Small in-memory cache for expensive dashboard calculations (per server instance).
 * - Entries live for `ttlMs`; concurrent callers for the same key share one computation.
 * - Any data change in this instance (tick, edit, import, connect) calls `invalidateCache()`, so
 *   people never see their own change disappear; changes made elsewhere (the sync) show within ttlMs.
 */

type Entry = { at: number; version: number; value: Promise<unknown> };

const store = new Map<string, Entry>();
let version = 0;
const MAX_ENTRIES = 200;

export function invalidateCache() {
  version++;
  store.clear();
}

export async function memo<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = store.get(key);
  if (hit && hit.version === version && Date.now() - hit.at < ttlMs) return hit.value as Promise<T>;
  const value = fn();
  if (store.size >= MAX_ENTRIES) store.delete(store.keys().next().value as string);
  store.set(key, { at: Date.now(), version, value });
  // A failed computation must not stay cached.
  value.catch(() => {
    if (store.get(key)?.value === value) store.delete(key);
  });
  return value;
}

/** Stable cache key for a query scope / parameters object. */
export const cacheKey = (name: string, ...parts: unknown[]) => `${name}:${JSON.stringify(parts)}`;
