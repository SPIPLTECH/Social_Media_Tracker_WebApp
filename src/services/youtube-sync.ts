import { Types } from "mongoose";
import { ALC } from "@/models/ALC";
import { SocialPost } from "@/models/SocialPost";
import { istDay } from "@/lib/dates";
import { campaignPostFilter, isCampaignPost } from "@/lib/campaign";

/**
 * YouTube channels through Google's official YouTube Data API v3 (free daily quota: 10,000 units).
 * Per check: playlistItems.list on the channel's uploads playlist (1 unit) + videos.list for counts
 * (1 unit). The channel id is resolved once from the @handle (channels.list, 1 unit) and remembered.
 * Setting: YOUTUBE_API_KEY (Google Cloud -> YouTube Data API v3 -> API key).
 */

export interface YoutubeConfig {
  apiKey: string;
}

export function getYoutubeConfig(): YoutubeConfig | null {
  const apiKey = process.env.YOUTUBE_API_KEY?.trim();
  return apiKey ? { apiKey } : null;
}

const API = "https://www.googleapis.com/youtube/v3";

interface YtError {
  error?: { code?: number; message?: string; errors?: { reason?: string }[] };
}

async function ytGet<T>(cfg: YoutubeConfig, path: string, params: Record<string, string>, fetchImpl: typeof fetch) {
  const qs = new URLSearchParams({ ...params, key: cfg.apiKey });
  try {
    const res = await fetchImpl(`${API}/${path}?${qs.toString()}`, { signal: AbortSignal.timeout(15000), cache: "no-store" });
    const body = (await res.json().catch(() => null)) as (T & YtError) | null;
    if (!res.ok || !body || body.error) {
      const reason = body?.error?.errors?.[0]?.reason ?? "";
      return { ok: false as const, status: res.status, reason, message: body?.error?.message ?? `HTTP ${res.status}` };
    }
    return { ok: true as const, data: body as T };
  } catch (err) {
    return { ok: false as const, status: 0, reason: "network", message: err instanceof Error ? err.message : "Network error" };
  }
}

const QUOTA_REASONS = new Set(["quotaExceeded", "dailyLimitExceeded", "rateLimitExceeded", "userRateLimitExceeded"]);

/** Which channel a stored YouTube link points at: channel id, @handle, legacy /user/ name or one of its videos. */
export function channelLookup(dedupeKey: string | null | undefined): { id?: string; forHandle?: string; forUsername?: string; videoId?: string } | null {
  if (!dedupeKey) return null;
  const [, kind, value] = dedupeKey.split(":");
  if (kind === "video") return { videoId: value };
  if (kind === "id") return { id: value };
  if (kind === "handle") return { forHandle: `@${value}` };
  if (kind === "user") return { forUsername: value };
  return null; // /c/ custom URLs cannot be looked up through the API
}

export interface YoutubeSyncOptions {
  scope?: Record<string, unknown>;
  config?: YoutubeConfig | null;
  fetchImpl?: typeof fetch;
  /** Re-check interval for every channel (minutes). Default: adaptive (see below). */
  minIntervalMinutes?: number;
  maxChannels?: number;
  timeBudgetMs?: number;
}

export async function runYoutubeSync(opts: YoutubeSyncOptions = {}) {
  const cfg = opts.config === undefined ? getYoutubeConfig() : opts.config;
  const stats = { status: "COMPLETED" as "COMPLETED" | "STOPPED" | "NOT_CONFIGURED", channelsChecked: 0, channelsOk: 0, notFound: 0, newVideos: 0, stopReason: null as string | null };
  if (!cfg) return { ...stats, status: "NOT_CONFIGURED" as const };
  const fetchImpl = opts.fetchImpl ?? fetch;
  const started = Date.now();
  const timeBudget = opts.timeBudgetMs ?? 45_000;

  // Adaptive: channels without a video today every YOUTUBE_PENDING_RECHECK_MINUTES (60), others every
  // YOUTUBE_RECHECK_MINUTES (180). An explicit minIntervalMinutes applies to every channel.
  const recheck = opts.minIntervalMinutes ?? (Number(process.env.YOUTUBE_RECHECK_MINUTES) || 180);
  const pending = opts.minIntervalMinutes ?? Math.min(recheck, Number(process.env.YOUTUBE_PENDING_RECHECK_MINUTES) || 60);
  const cutoff = new Date(Date.now() - recheck * 60_000);
  const pendingCutoff = new Date(Date.now() - pending * 60_000);
  const postedToday = await SocialPost.distinct("alcId", { platform: "YOUTUBE", publishedDate: istDay(), ...campaignPostFilter() });

  const alcs = await ALC.find(
    {
      ...(opts.scope ?? {}),
      isActive: true,
      "youtube.url": { $type: "string" },
      "youtube.status": { $in: ["VALID", "NEEDS_REVIEW"] },
      $or: [
        { "youtubeSync.lastCheckedAt": null },
        { "youtubeSync.lastCheckedAt": { $exists: false } },
        { "youtubeSync.lastCheckedAt": { $lt: cutoff } },
        { "youtubeSync.lastCheckedAt": { $lt: pendingCutoff }, _id: { $nin: postedToday } },
      ],
    },
    { "youtube.dedupeKey": 1, "youtube.handle": 1, "youtubeSync.channelId": 1 },
  )
    .sort({ "youtubeSync.lastCheckedAt": 1, _id: 1 })
    .lean();

  // One API round per channel, even when several ALCs registered the same channel.
  const groups = new Map<string, { key: string; channelId: string | null; alcIds: Types.ObjectId[] }>();
  for (const a of alcs) {
    const key = a.youtubeSync?.channelId ? `yt:id:${a.youtubeSync.channelId}` : a.youtube?.dedupeKey;
    if (!key) continue;
    const g = groups.get(key) ?? { key, channelId: a.youtubeSync?.channelId ?? null, alcIds: [] };
    g.alcIds.push(a._id);
    groups.set(key, g);
  }

  for (const g of groups.values()) {
    if (stats.channelsChecked >= (opts.maxChannels ?? 200) || Date.now() - started > timeBudget) {
      stats.status = "STOPPED";
      stats.stopReason = "Time budget reached; continuing next run";
      break;
    }
    stats.channelsChecked++;
    const now = new Date();
    const fail = async (status: "NO_DATA" | "ERROR", error: string) =>
      ALC.updateMany({ _id: { $in: g.alcIds } }, { $set: { "youtubeSync.status": status, "youtubeSync.lastCheckedAt": now, "youtubeSync.error": error } });

    // 1. Resolve the channel once.
    let channelId = g.channelId;
    let channelTitle: string | null = null;
    let subscribers: number | null = null;
    if (!channelId) {
      let lookup = channelLookup(g.key);
      if (!lookup) {
        await fail("ERROR", "Old-style custom channel URL - add the @handle link");
        continue;
      }
      // A video link: find the channel that uploaded it (1 unit).
      if (lookup.videoId) {
        const vid = await ytGet<{ items?: { snippet?: { channelId?: string } }[] }>(cfg, "videos", { part: "snippet", id: lookup.videoId }, fetchImpl);
        if (!vid.ok) {
          if (QUOTA_REASONS.has(vid.reason)) {
            stats.status = "STOPPED";
            stats.stopReason = "YouTube API quota reached; continuing tomorrow";
            break;
          }
          await fail("ERROR", `YouTube API: ${vid.message}`.slice(0, 300));
          continue;
        }
        const owner = vid.data.items?.[0]?.snippet?.channelId;
        if (!owner) {
          stats.notFound++;
          await fail("NO_DATA", "Video not found - add the channel (@handle) link");
          continue;
        }
        lookup = { id: owner };
      }
      const ch = await ytGet<{ items?: { id: string; snippet?: { title?: string }; statistics?: { subscriberCount?: string } }[] }>(
        cfg,
        "channels",
        { part: "id,snippet,statistics", ...lookup },
        fetchImpl,
      );
      if (!ch.ok) {
        if (QUOTA_REASONS.has(ch.reason)) {
          stats.status = "STOPPED";
          stats.stopReason = "YouTube API quota reached; continuing tomorrow";
          break;
        }
        await fail("ERROR", `YouTube API: ${ch.message}`.slice(0, 300));
        continue;
      }
      const item = ch.data.items?.[0];
      if (!item) {
        stats.notFound++;
        await fail("NO_DATA", "Channel not found - check the YouTube link");
        continue;
      }
      channelId = item.id;
      channelTitle = item.snippet?.title ?? null;
      subscribers = item.statistics?.subscriberCount ? Number(item.statistics.subscriberCount) : null;
    }

    // 2. Latest uploads (uploads playlist = "UU" + channel id without "UC").
    const uploads = await ytGet<{ items?: { contentDetails?: { videoId?: string; videoPublishedAt?: string } }[] }>(
      cfg,
      "playlistItems",
      { part: "contentDetails", playlistId: `UU${channelId.slice(2)}`, maxResults: "5" },
      fetchImpl,
    );
    if (!uploads.ok) {
      if (QUOTA_REASONS.has(uploads.reason)) {
        stats.status = "STOPPED";
        stats.stopReason = "YouTube API quota reached; continuing tomorrow";
        break;
      }
      // A channel with no videos has no uploads playlist yet.
      if (uploads.status === 404) {
        stats.channelsOk++;
        await ALC.updateMany(
          { _id: { $in: g.alcIds } },
          { $set: { "youtubeSync.status": "OK", "youtubeSync.channelId": channelId, "youtubeSync.lastCheckedAt": now, "youtubeSync.lastSuccessAt": now, "youtubeSync.error": null } },
        );
        continue;
      }
      await fail("ERROR", `YouTube API: ${uploads.message}`.slice(0, 300));
      continue;
    }
    const videos = (uploads.data.items ?? []).map((i) => i.contentDetails).filter((c): c is { videoId: string; videoPublishedAt: string } => !!c?.videoId && !!c.videoPublishedAt);

    // 3. Counts for those videos.
    const stats2 = new Map<string, { views?: string; likes?: string; comments?: string; title?: string; description?: string }>();
    if (videos.length) {
      const v = await ytGet<{ items?: { id: string; snippet?: { title?: string; description?: string }; statistics?: { viewCount?: string; likeCount?: string; commentCount?: string } }[] }>(
        cfg,
        "videos",
        { part: "statistics,snippet", id: videos.map((x) => x.videoId).join(",") },
        fetchImpl,
      );
      if (v.ok) for (const it of v.data.items ?? []) stats2.set(it.id, { views: it.statistics?.viewCount, likes: it.statistics?.likeCount, comments: it.statistics?.commentCount, title: it.snippet?.title, description: it.snippet?.description });
    }

    const num = (x?: string) => (x === undefined ? null : Number(x));
    for (const alcId of g.alcIds) {
      const ops = videos.map((vd) => {
        const at = new Date(vd.videoPublishedAt);
        const s = stats2.get(vd.videoId);
        return {
          updateOne: {
            filter: { platform: "YOUTUBE" as const, alcId, externalId: vd.videoId },
            update: {
              $set: {
                accountHandle: channelId!,
                permalink: `https://www.youtube.com/watch?v=${vd.videoId}`,
                publishedAt: at,
                publishedDate: istDay(at),
                mediaType: "VIDEO",
                caption: s?.title ? s.title.slice(0, 500) : null,
                campaign: isCampaignPost(s?.title, s?.description),
                viewCount: num(s?.views),
                likeCount: num(s?.likes),
                commentsCount: num(s?.comments),
                source: "YOUTUBE_API" as const,
                lastSeenAt: now,
              },
              $setOnInsert: { firstSeenAt: now },
            },
            upsert: true,
          },
        };
      });
      if (ops.length) stats.newVideos += (await SocialPost.bulkWrite(ops)).upsertedCount;
    }
    stats.channelsOk++;
    await ALC.updateMany(
      { _id: { $in: g.alcIds } },
      {
        $set: {
          "youtubeSync.status": "OK",
          "youtubeSync.channelId": channelId,
          "youtubeSync.lastCheckedAt": now,
          "youtubeSync.lastSuccessAt": now,
          "youtubeSync.error": null,
          ...(channelTitle ? { "youtubeSync.channelTitle": channelTitle } : {}),
          ...(subscribers !== null ? { "youtubeSync.subscriberCount": subscribers } : {}),
        },
      },
    );
  }
  return stats;
}
