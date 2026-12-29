import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import { connectDB, disconnectDB } from "@/lib/db";
import { istDay } from "@/lib/dates";
import { ALC } from "@/models/ALC";
import { SocialPost } from "@/models/SocialPost";
import { isUsableLink, normalizeLink } from "@/lib/social-links";
import { runYoutubeSync } from "@/services/youtube-sync";
import { getDailyTracking, rowStatus } from "@/services/tracking";

delete process.env.CAMPAIGN_HASHTAGS; // hashtag rule off (default); tested in campaign.test.ts
const TEST_URI = process.env.MONGODB_URI_TEST ?? "mongodb://127.0.0.1:27017/alc_tracking_test";
const today = istDay();

beforeAll(async () => {
  if (!/test/i.test(TEST_URI)) throw new Error("Refusing to run: test database name must contain 'test'");
  await connectDB(TEST_URI);
  await Promise.all([ALC.syncIndexes(), SocialPost.syncIndexes()]);
});
beforeEach(async () => {
  await Promise.all([ALC.deleteMany({}), SocialPost.deleteMany({})]);
});
afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await disconnectDB();
});

describe("YouTube links", () => {
  it("normalises YouTube channel links; video links are kept for channel lookup", () => {
    expect(normalizeLink("YOUTUBE", "https://youtube.com/@padmavati_infotech?si=lp5haicjjKURQMAv")).toMatchObject({
      url: "https://www.youtube.com/@padmavati_infotech",
      handle: "padmavati_infotech",
      dedupeKey: "yt:handle:padmavati_infotech",
      status: "VALID",
    });
    expect(normalizeLink("YOUTUBE", "https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv").dedupeKey).toBe("yt:id:UCabcdefghijklmnopqrstuv");
    expect(normalizeLink("YOUTUBE", "@mychannel").url).toBe("https://www.youtube.com/@mychannel");
    expect(normalizeLink("YOUTUBE", "https://www.youtube.com/c/OldName").status).toBe("NEEDS_REVIEW");
    const video = normalizeLink("YOUTUBE", "https://youtu.be/dQw4w9WgXcQ?si=abc");
    expect(video).toMatchObject({ status: "NEEDS_REVIEW", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", dedupeKey: "yt:video:dQw4w9WgXcQ" });
    expect(video.issues).toContain("POST_OR_REEL_LINK");
    expect(isUsableLink(video)).toBe(true);
    expect(normalizeLink("YOUTUBE", "https://www.youtube.com/watch?v=RbUk4Eg3mBk").dedupeKey).toBe("yt:video:RbUk4Eg3mBk");
    expect(isUsableLink(normalizeLink("YOUTUBE", "https://www.youtube.com/playlist?list=PL123"))).toBe(false);
  });

  it("reads handles written next to a name, and @ inside a link is not an email", () => {
    expect(normalizeLink("YOUTUBE", "COMPUSIS ACADEMY\n@COMPUSISACADEMY-w8q")).toMatchObject({ status: "VALID", url: "https://www.youtube.com/@COMPUSISACADEMY-w8q" });
    expect(normalizeLink("YOUTUBE", "https://youtube.com/@u.vcomputerinstitute1955?si=Too")).toMatchObject({ status: "VALID", handle: "u.vcomputerinstitute1955" });
    expect(normalizeLink("YOUTUBE", "someone@gmail.com").issues).toContain("EMAIL_ADDRESS");
    expect(normalizeLink("YOUTUBE", "14210327 Pronet Computer Institute").status).toBe("INVALID");
    expect(normalizeLink("YOUTUBE", "https://www.instagram.com/someone/").status).toBe("INVALID");
    expect(normalizeLink("YOUTUBE", "").status).toBe("MISSING");
  });
});

/** Fake YouTube Data API keyed by endpoint. */
function fakeYoutube(routes: { channels?: unknown; playlistItems?: { status?: number; body: unknown }; videos?: unknown; channelsStatus?: number }) {
  const calls: string[] = [];
  const impl = (async (input: string | URL) => {
    const url = new URL(String(input));
    const endpoint = url.pathname.split("/").pop()!;
    calls.push(`${endpoint}?${[...url.searchParams.entries()].filter(([k]) => k !== "key").map(([k, v]) => `${k}=${v}`).join("&")}`);
    if (endpoint === "channels") return Response.json(routes.channels ?? { items: [] }, { status: routes.channelsStatus ?? 200 });
    if (endpoint === "playlistItems") return Response.json(routes.playlistItems?.body ?? { items: [] }, { status: routes.playlistItems?.status ?? 200 });
    if (endpoint === "videos") return Response.json(routes.videos ?? { items: [] });
    return Response.json({ error: { message: "unknown" } }, { status: 400 });
  }) as typeof fetch;
  return { impl, calls };
}

const ytAlc = (code: string, url: string) => ALC.create({ alcCode: code, alcName: `Centre ${code}`, district: "Wardha", youtube: { ...normalizeLink("YOUTUBE", url), source: "IMPORT" } });

describe("YouTube sync", () => {
  it("resolves the @handle once, stores today's video with views, and reuses the channel id", async () => {
    const a = await ytAlc("9101", "https://youtube.com/@padmavati_infotech");
    const yt = fakeYoutube({
      channels: { items: [{ id: "UCabcdefghijklmnopqrstuv", snippet: { title: "Padmavati Infotech" }, statistics: { subscriberCount: "42" } }] },
      playlistItems: { body: { items: [{ contentDetails: { videoId: "vid1", videoPublishedAt: new Date().toISOString() } }] } },
      videos: { items: [{ id: "vid1", snippet: { title: "AI awareness" }, statistics: { viewCount: "120", likeCount: "9", commentCount: "2" } }] },
    });
    const r = await runYoutubeSync({ config: { apiKey: "k" }, fetchImpl: yt.impl, minIntervalMinutes: 0 });
    expect(r).toMatchObject({ channelsChecked: 1, channelsOk: 1, newVideos: 1 });
    expect(yt.calls[0]).toBe("channels?part=id,snippet,statistics&forHandle=@padmavati_infotech");
    expect(yt.calls[1]).toContain("playlistId=UUabcdefghijklmnopqrstuv");
    const post = await SocialPost.findOne({ alcId: a._id }).lean();
    expect(post).toMatchObject({ platform: "YOUTUBE", source: "YOUTUBE_API", viewCount: 120, likeCount: 9, publishedDate: today, permalink: "https://www.youtube.com/watch?v=vid1" });
    expect((await ALC.findById(a._id).lean())?.youtubeSync).toMatchObject({ status: "OK", channelId: "UCabcdefghijklmnopqrstuv", channelTitle: "Padmavati Infotech", subscriberCount: 42 });

    // Second run: no channel lookup, posted today -> skipped by the adaptive schedule unless forced.
    const yt2 = fakeYoutube({ playlistItems: { body: { items: [] } } });
    await runYoutubeSync({ config: { apiKey: "k" }, fetchImpl: yt2.impl, minIntervalMinutes: 0 });
    expect(yt2.calls.some((c) => c.startsWith("channels"))).toBe(false);

    const tracking = await getDailyTracking({ date: today, page: 1, pageSize: 10 }, {});
    expect(tracking.items[0]).toMatchObject({ status: "POSTED", youtube: { status: "POSTED", source: "API" } });
  });

  it("marks unknown channels and stops when the daily quota is used up", async () => {
    const missing = await ytAlc("9102", "@doesnotexist");
    await runYoutubeSync({ config: { apiKey: "k" }, fetchImpl: fakeYoutube({ channels: { items: [] } }).impl, minIntervalMinutes: 0 });
    expect((await ALC.findById(missing._id).lean())?.youtubeSync?.status).toBe("NO_DATA");

    await ytAlc("9103", "@quota_one");
    await ytAlc("9104", "@quota_two");
    const quota = fakeYoutube({ channelsStatus: 403, channels: { error: { code: 403, message: "quota", errors: [{ reason: "quotaExceeded" }] } } });
    const r = await runYoutubeSync({ config: { apiKey: "k" }, fetchImpl: quota.impl, minIntervalMinutes: 0, scope: { alcCode: { $in: ["9103", "9104"] } } });
    expect(r.status).toBe("STOPPED");
    expect(r.stopReason).toMatch(/quota/);
    expect(quota.calls).toHaveLength(1);
  });

  it("finds the channel from a video link", async () => {
    const a = await ytAlc("9106", "https://youtu.be/p_QIYGQXE8s?si=x");
    const yt = fakeYoutube({
      videos: { items: [{ id: "p_QIYGQXE8s", snippet: { channelId: "UCzyxwvutsrqponmlkjihgfe", title: "Old video" } }] },
      channels: { items: [{ id: "UCzyxwvutsrqponmlkjihgfe", snippet: { title: "Pronet" }, statistics: { subscriberCount: "5" } }] },
      playlistItems: { body: { items: [] } },
    });
    await runYoutubeSync({ config: { apiKey: "k" }, fetchImpl: yt.impl, minIntervalMinutes: 0 });
    expect(yt.calls[0]).toBe("videos?part=snippet&id=p_QIYGQXE8s");
    expect(yt.calls[1]).toBe("channels?part=id,snippet,statistics&id=UCzyxwvutsrqponmlkjihgfe");
    expect((await ALC.findById(a._id).lean())?.youtubeSync).toMatchObject({ status: "OK", channelId: "UCzyxwvutsrqponmlkjihgfe" });
  });

  it("does nothing without an API key", async () => {
    await ytAlc("9105", "@nokey");
    expect((await runYoutubeSync({ config: null })).status).toBe("NOT_CONFIGURED");
  });
});

describe("Row status", () => {
  it("counts a YouTube video as posted today even without Instagram/Facebook", () => {
    expect(rowStatus("NO_ACCOUNT", "NO_ACCOUNT", ["POSTED"])).toBe("POSTED");
    expect(rowStatus("NO_POST_YET", "NO_ACCOUNT", ["NO_POST_YET"])).toBe("NOT_POSTED");
  });
});
