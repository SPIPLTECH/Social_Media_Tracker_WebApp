/**
 * Minimal Apify client (https://docs.apify.com/api/v2). Apify actors collect *public* posts
 * without logging in to any of our accounts. Runs are started asynchronously and collected on a
 * later call, so serverless functions never wait for a scrape to finish.
 */

export interface ApifyConfig {
  token: string;
  instagramActor: string;
  facebookActor: string;
  /** Used for Facebook profiles the (cheaper) primary actor cannot read. Same as facebookActor if unset. */
  facebookFallbackActor: string;
  /** Posts requested per profile per run (keeps cost bounded). */
  postsPerProfile: number;
}

export function getApifyConfig(): ApifyConfig | null {
  const token = process.env.APIFY_TOKEN?.trim();
  if (!token) return null;
  return {
    token,
    instagramActor: process.env.APIFY_INSTAGRAM_ACTOR?.trim() || "apify/instagram-post-scraper",
    facebookActor: process.env.APIFY_FACEBOOK_ACTOR?.trim() || "apify/facebook-posts-scraper",
    facebookFallbackActor: process.env.APIFY_FACEBOOK_FALLBACK_ACTOR?.trim() || process.env.APIFY_FACEBOOK_ACTOR?.trim() || "apify/facebook-posts-scraper",
    postsPerProfile: Math.min(10, Math.max(1, Number(process.env.APIFY_POSTS_PER_PROFILE) || 3)),
  };
}

const BASE = "https://api.apify.com/v2";
// Actor IDs use "~" instead of "/" in API paths.
const actorPath = (actor: string) => encodeURIComponent(actor.replace("/", "~"));

async function call<T>(cfg: ApifyConfig, path: string, init: RequestInit = {}, fetchImpl: typeof fetch = fetch): Promise<T> {
  const res = await fetchImpl(`${BASE}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(30_000),
    cache: "no-store",
  });
  const body = (await res.json().catch(() => null)) as { data?: T; error?: { type?: string; message?: string } } | T | null;
  if (!res.ok) {
    const err = (body as { error?: { type?: string; message?: string } } | null)?.error;
    throw new Error(`Apify ${res.status}${err?.type ? ` ${err.type}` : ""}: ${err?.message ?? "request failed"}`);
  }
  return ((body as { data?: T })?.data ?? body) as T;
}

export interface ApifyRun {
  id: string;
  status: "READY" | "RUNNING" | "SUCCEEDED" | "FAILED" | "TIMING-OUT" | "TIMED-OUT" | "ABORTING" | "ABORTED";
  defaultDatasetId: string;
  usageTotalUsd?: number;
}

export function startActorRun(cfg: ApifyConfig, actor: string, input: unknown, fetchImpl?: typeof fetch) {
  // timeout = max run seconds, so a stuck run cannot keep spending.
  return call<ApifyRun>(cfg, `/acts/${actorPath(actor)}/runs?timeout=900`, { method: "POST", body: JSON.stringify(input) }, fetchImpl);
}

export function getRun(cfg: ApifyConfig, runId: string, fetchImpl?: typeof fetch) {
  return call<ApifyRun>(cfg, `/actor-runs/${encodeURIComponent(runId)}`, {}, fetchImpl);
}

export function getDatasetItems<T = Record<string, unknown>>(cfg: ApifyConfig, datasetId: string, fetchImpl?: typeof fetch) {
  return call<T[]>(cfg, `/datasets/${encodeURIComponent(datasetId)}/items?clean=true&format=json`, {}, fetchImpl);
}

export const RUN_FINISHED = new Set(["SUCCEEDED", "FAILED", "TIMED-OUT", "ABORTED"]);
