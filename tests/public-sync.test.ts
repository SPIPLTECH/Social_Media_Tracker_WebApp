import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import { connectDB, disconnectDB } from "@/lib/db";
import { ALC } from "@/models/ALC";
import { SocialPost } from "@/models/SocialPost";
import { PublicSyncRun } from "@/models/PublicSyncRun";
import type { ApifyConfig } from "@/lib/apify";
import { collectPublicSyncs, monthSpendUsd, parseFacebookItem, parseInstagramItem, startPublicSync, urlKey, withinActiveHours } from "@/services/public-sync";
import { getDailyTracking } from "@/services/tracking";
import { istDay } from "@/lib/dates";

// These tests cover counting/scheduling; the campaign hashtag rule is tested in campaign.test.ts.
process.env.CAMPAIGN_HASHTAGS = "NONE";
const TEST_URI = process.env.MONGODB_URI_TEST ?? "mongodb://127.0.0.1:27017/alc_tracking_test";
const cfg: ApifyConfig = { token: "apify-test", instagramActor: "apify/instagram-post-scraper", facebookActor: "apify/facebook-posts-scraper", facebookFallbackActor: "apify/facebook-posts-scraper", postsPerProfile: 2 };
const nowIso = () => new Date().toISOString();

/** Fake Apify API: start run → status → dataset items. */
function fakeApify(items: Record<string, unknown[]>, runStatus = "SUCCEEDED") {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  let n = 0;
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method: init?.method ?? "GET", path: url.pathname, body });
    const json = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200, headers: { "content-type": "application/json" } });
    if (url.pathname.match(/\/acts\/.+\/runs$/)) {
      const actor = decodeURIComponent(url.pathname.split("/")[3]).replace("~", "/");
      n++;
      return json({ id: `run${n}`, status: "RUNNING", defaultDatasetId: `ds:${actor}` });
    }
    if (url.pathname.startsWith("/v2/actor-runs/")) return json({ id: "x", status: runStatus, defaultDatasetId: "", usageTotalUsd: 0.04 });
    if (url.pathname.startsWith("/v2/datasets/")) {
      const ds = decodeURIComponent(url.pathname.split("/")[3]);
      return new Response(JSON.stringify(items[ds.replace("ds:", "")] ?? []), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  return { impl, calls };
}

beforeAll(async () => {
  if (!/test/i.test(TEST_URI)) throw new Error("Refusing to run: test database name must contain 'test'");
  await connectDB(TEST_URI);
  await Promise.all([ALC.syncIndexes(), SocialPost.syncIndexes(), PublicSyncRun.syncIndexes()]);
});
beforeEach(async () => {
  await Promise.all([ALC.deleteMany({}), SocialPost.deleteMany({}), PublicSyncRun.deleteMany({})]);
});
afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await disconnectDB();
});

describe("parsers", () => {
  it("parses Instagram scraper items", () => {
    const p = parseInstagramItem({ id: "123", shortCode: "AbC1", ownerUsername: "Some.User", timestamp: "2026-12-17T05:00:00.000Z", type: "Video", productType: "clips", likesCount: 7, commentsCount: 1, videoPlayCount: 250, url: "https://www.instagram.com/p/AbC1/" });
    expect(p).toMatchObject({ key: "some.user", externalId: "sc:AbC1", mediaType: "VIDEO", productType: "REELS", likeCount: 7, viewCount: 250 });
    expect(parseInstagramItem({ username: "gone_user", error: "not_found" })).toEqual({ key: "gone_user", error: "not_found" });
  });
  it("parses Facebook scraper items and matches them to the requested URL", () => {
    const p = parseFacebookItem({ postId: "999", facebookUrl: "https://www.facebook.com/HiTech1999/", url: "https://www.facebook.com/hitech1999/posts/999", time: "2026-12-17T06:00:00.000Z", likes: 12, comments: 3, text: "AI awareness" });
    expect(p).toMatchObject({ key: urlKey("https://m.facebook.com/hitech1999"), externalId: "999", likeCount: 12, commentsCount: 3 });
    expect(urlKey("https://www.facebook.com/profile.php?id=100083024049913&ref=x")).toBe("facebook.com/profile.php?id=100083024049913");
  });
});

describe("public sync", () => {
  async function seed() {
    const personal = await ALC.create({
      alcCode: "8001",
      alcName: "Personal IG",
      district: "Nagpur",
      instagram: { handle: "personal_ig", url: "https://www.instagram.com/personal_ig/", status: "VALID" },
      instagramSync: { status: "NOT_PROFESSIONAL", lastCheckedAt: new Date() },
      facebook: { url: "https://www.facebook.com/hitech1999", status: "VALID" },
    });
    const business = await ALC.create({
      alcCode: "8002",
      alcName: "Business IG",
      district: "Nagpur",
      instagram: { handle: "biz_ig", url: "https://www.instagram.com/biz_ig/", status: "VALID" },
      instagramSync: { status: "OK", lastCheckedAt: new Date(), lastSuccessAt: new Date() },
      facebook: { url: "https://www.facebook.com/private.person", status: "VALID" },
    });
    const reelLink = await ALC.create({
      alcCode: "8003",
      alcName: "Reel link only",
      district: "Nagpur",
      facebook: { url: "https://www.facebook.com/share/r/1KT8W1taa2/", status: "NEEDS_REVIEW", issues: ["SHARE_LINK", "POST_OR_REEL_LINK"] },
    });
    return { personal, business, reelLink };
  }

  it("does nothing without APIFY_TOKEN", async () => {
    expect(await startPublicSync("INSTAGRAM", { trigger: "CRON", config: null })).toMatchObject({ started: false });
  });

  it("only sends accounts Meta cannot see (Instagram) and real profile links (Facebook)", async () => {
    await seed();
    const api = fakeApify({});
    await startPublicSync("INSTAGRAM", { trigger: "MANUAL", config: cfg, fetchImpl: api.impl, minIntervalHours: 0 });
    await startPublicSync("FACEBOOK", { trigger: "MANUAL", config: cfg, fetchImpl: api.impl, minIntervalHours: 0 });
    const starts = api.calls.filter((c) => c.method === "POST");
    expect(starts[0].body).toEqual({ username: ["personal_ig"], resultsLimit: 2 });
    expect((starts[1].body as { startUrls: { url: string }[] }).startUrls.map((u) => u.url)).toEqual(["https://www.facebook.com/hitech1999", "https://www.facebook.com/private.person"]);
    // Interval guard: a second start right away is skipped.
    expect(await startPublicSync("INSTAGRAM", { trigger: "CRON", config: cfg, fetchImpl: api.impl, minIntervalHours: 4 })).toMatchObject({ started: false });
  });

  it("collects posts, marks hidden profiles, and feeds the daily tracking view", async () => {
    const { personal, business } = await seed();
    const api = fakeApify({
      "apify/instagram-post-scraper": [{ id: "1", shortCode: "Ig1", ownerUsername: "personal_ig", timestamp: nowIso(), type: "Image", likesCount: 4, commentsCount: 0 }],
      "apify/facebook-posts-scraper": [
        { postId: "f1", facebookUrl: "https://www.facebook.com/hitech1999", url: "https://www.facebook.com/hitech1999/posts/f1", time: nowIso(), likes: 9, comments: 2 },
        { postId: "f0", facebookUrl: "https://www.facebook.com/hitech1999", url: "https://www.facebook.com/hitech1999/posts/f0", time: "2026-11-01T05:00:00.000Z", likes: 1 },
      ],
    });
    await startPublicSync("INSTAGRAM", { trigger: "MANUAL", config: cfg, fetchImpl: api.impl, minIntervalHours: 0 });
    await startPublicSync("FACEBOOK", { trigger: "MANUAL", config: cfg, fetchImpl: api.impl, minIntervalHours: 0 });
    const collected = await collectPublicSyncs({ config: cfg, fetchImpl: api.impl });
    expect(collected.map((c) => [c.platform, c.newPosts, c.withPosts, c.withoutData]).sort()).toEqual([
      ["FACEBOOK", 2, 1, 1],
      ["INSTAGRAM", 1, 1, 0],
    ]);

    const p = await ALC.findById(personal._id).lean();
    const b = await ALC.findById(business._id).lean();
    expect(p?.instagramPublicSync?.status).toBe("OK");
    expect(p?.facebookSync?.status).toBe("OK");
    expect(b?.facebookSync?.status).toBe("NO_DATA");
    expect(await PublicSyncRun.countDocuments({ status: "COLLECTED" })).toBe(2);

    const data = await getDailyTracking({ date: istDay(), page: 1, pageSize: 50 }, {});
    const byCode = Object.fromEntries(data.items.map((r) => [r.alcCode, r]));
    expect(byCode["8001"]).toMatchObject({ status: "POSTED", instagram: { status: "POSTED", source: "API" }, facebook: { status: "POSTED", source: "API" } });
    expect(byCode["8001"].facebook.posts[0]).toMatchObject({ likeCount: 9, permalink: "https://www.facebook.com/hitech1999/posts/f1" });
    // Hidden Facebook profile is "can't see", never "not posted".
    expect(byCode["8002"].facebook.status).toBe("NOT_TRACKABLE");
    expect(byCode["8003"].facebook.status).toBe("NOT_CHECKED");

    // Re-collecting / re-running never duplicates posts.
    await collectPublicSyncs({ config: cfg, fetchImpl: api.impl });
    await startPublicSync("FACEBOOK", { trigger: "MANUAL", config: cfg, fetchImpl: api.impl, minIntervalHours: 0 });
    await collectPublicSyncs({ config: cfg, fetchImpl: api.impl });
    expect(await SocialPost.countDocuments({ platform: "FACEBOOK" })).toBe(2);
  });

  it("saves credit: skips ALCs that already posted today and recently-hidden profiles", async () => {
    const { personal, business } = await seed();
    // personal already has an Instagram post today -> not re-checked on Instagram.
    await SocialPost.create({ platform: "INSTAGRAM", alcId: personal._id, externalId: "x1", accountHandle: "personal_ig", publishedAt: new Date(), publishedDate: istDay(), firstSeenAt: new Date(), lastSeenAt: new Date() });
    // business's Facebook profile returned nothing an hour ago -> skipped for now.
    await ALC.updateOne({ _id: business._id }, { $set: { "facebookSync.status": "NO_DATA", "facebookSync.lastCheckedAt": new Date(Date.now() - 3600_000) } });
    const api = fakeApify({});
    expect(await startPublicSync("INSTAGRAM", { trigger: "MANUAL", config: cfg, fetchImpl: api.impl, minIntervalHours: 0 })).toMatchObject({ started: false, reason: "No profiles need a public check" });
    await startPublicSync("FACEBOOK", { trigger: "MANUAL", config: cfg, fetchImpl: api.impl, minIntervalHours: 0 });
    const fbStart = api.calls.find((c) => c.method === "POST");
    expect((fbStart?.body as { startUrls: { url: string }[] }).startUrls.map((u) => u.url)).toEqual(["https://www.facebook.com/hitech1999"]);
  });

  it("stops scheduled runs once the monthly budget is spent, but still allows a forced run", async () => {
    await seed();
    await PublicSyncRun.create({ platform: "FACEBOOK", actor: "x", apifyRunId: "old", datasetId: "d", status: "COLLECTED", trigger: "CRON", startedAt: new Date(), costUsd: 5.2 });
    expect(await monthSpendUsd()).toBeCloseTo(5.2);
    const before = process.env.APIFY_MONTHLY_BUDGET_USD;
    process.env.APIFY_MONTHLY_BUDGET_USD = "5";
    try {
      const api = fakeApify({});
      expect(await startPublicSync("FACEBOOK", { trigger: "CRON", config: cfg, fetchImpl: api.impl, minIntervalHours: 1 })).toMatchObject({ started: false, reason: expect.stringMatching(/budget/) });
      expect(api.calls).toHaveLength(0);
      expect(await startPublicSync("FACEBOOK", { trigger: "MANUAL", config: cfg, fetchImpl: api.impl, minIntervalHours: 0 })).toMatchObject({ started: true });
    } finally {
      if (before === undefined) delete process.env.APIFY_MONTHLY_BUDGET_USD;
      else process.env.APIFY_MONTHLY_BUDGET_USD = before;
    }
  });

  it("only runs scheduled checks during active hours", () => {
    const at = (istHour: number) => new Date(Date.UTC(2026, 11, 23, istHour, 0) - 5.5 * 3600_000);
    expect(withinActiveHours("7-23", at(6))).toBe(false);
    expect(withinActiveHours("7-23", at(7))).toBe(true);
    expect(withinActiveHours("7-23", at(22))).toBe(true);
    expect(withinActiveHours("7-23", at(23))).toBe(false);
    expect(withinActiveHours("", at(3))).toBe(true);
  });

  it("marks a failed provider run without touching ALC statuses", async () => {
    const { personal } = await seed();
    const api = fakeApify({}, "FAILED");
    await startPublicSync("INSTAGRAM", { trigger: "MANUAL", config: cfg, fetchImpl: api.impl, minIntervalHours: 0 });
    const res = await collectPublicSyncs({ config: cfg, fetchImpl: api.impl });
    expect(res[0].status).toBe("FAILED");
    expect((await ALC.findById(personal._id).lean())?.instagramPublicSync?.status).toBe("PENDING");
  });
});
