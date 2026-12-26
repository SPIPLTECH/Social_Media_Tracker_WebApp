import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import { connectDB, disconnectDB } from "@/lib/db";
import { ALC } from "@/models/ALC";
import { SocialPost } from "@/models/SocialPost";
import { SyncRun } from "@/models/SyncRun";
import { ManualCheck } from "@/models/ManualCheck";
import { buildDiscoveryUrl, type MetaConfig } from "@/lib/meta";
import { runInstagramSync } from "@/services/instagram-sync";
import { getDailyTracking } from "@/services/tracking";
import { istDay } from "@/lib/dates";

// These tests cover counting/scheduling; the campaign hashtag rule is tested in campaign.test.ts.
process.env.CAMPAIGN_HASHTAGS = "NONE";
const TEST_URI = process.env.MONGODB_URI_TEST ?? "mongodb://127.0.0.1:27017/alc_tracking_test";
const cfg: MetaConfig = { token: "test-token", igUserId: "17841400000000000", version: "v23.0", appSecret: "app-secret" };

const now = new Date();
const today = istDay(now);
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000).toISOString();

/** Fake Graph API: responds per username, records every call. */
function fakeMeta(responses: Record<string, { status?: number; body: unknown; usage?: object }>) {
  const calls: string[] = [];
  const impl = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    const username = /business_discovery\.username\(([^)]+)\)/.exec(url.searchParams.get("fields") ?? "")?.[1] ?? "";
    calls.push(username);
    const r = responses[username] ?? { status: 400, body: { error: { message: "unexpected", code: 1 } } };
    return new Response(JSON.stringify(r.body), {
      status: r.status ?? 200,
      headers: { "content-type": "application/json", ...(r.usage ? { "x-app-usage": JSON.stringify(r.usage) } : {}) },
    });
  }) as typeof fetch;
  return { impl, calls };
}

const discovery = (username: string, media: object[]) => ({
  body: { business_discovery: { username, name: username.toUpperCase(), followers_count: 120, media_count: media.length, media: { data: media } }, id: cfg.igUserId },
});

async function makeAlc(code: string, handle: string | null, district = "Nagpur") {
  return ALC.create({
    alcCode: code,
    alcName: `Centre ${code}`,
    district,
    instagram: handle
      ? { url: `https://www.instagram.com/${handle}/`, raw: handle, handle, dedupeKey: `ig:user:${handle}`, status: "VALID" }
      : { status: "INVALID", raw: "x@y.com", issues: ["EMAIL_ADDRESS"] },
  });
}

beforeAll(async () => {
  if (!/test/i.test(TEST_URI)) throw new Error("Refusing to run: test database name must contain 'test'");
  await connectDB(TEST_URI);
  await Promise.all([ALC.syncIndexes(), SocialPost.syncIndexes(), SyncRun.syncIndexes(), ManualCheck.syncIndexes()]);
});
beforeEach(async () => {
  await Promise.all([ALC.deleteMany({}), SocialPost.deleteMany({}), SyncRun.deleteMany({}), ManualCheck.deleteMany({})]);
});
afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await disconnectDB();
});

describe("Meta client", () => {
  it("builds a Business Discovery request with appsecret_proof", () => {
    const url = new URL(buildDiscoveryUrl(cfg, "some.handle", 10));
    expect(url.pathname).toBe(`/v23.0/${cfg.igUserId}`);
    expect(url.searchParams.get("fields")).toContain("business_discovery.username(some.handle)");
    expect(url.searchParams.get("fields")).toContain("media.limit(10)");
    expect(url.searchParams.get("appsecret_proof")).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe("Instagram sync", () => {
  it("does nothing and logs NOT_CONFIGURED without credentials", async () => {
    await makeAlc("1001", "alpha");
    const run = await runInstagramSync({ trigger: "CRON", config: null });
    expect(run.status).toBe("NOT_CONFIGURED");
    expect(await SocialPost.countDocuments()).toBe(0);
  });

  it("records posts, marks untrackable accounts, and calls each shared account once", async () => {
    const alpha = await makeAlc("1001", "alpha");
    const shared1 = await makeAlc("1002", "shared_acc");
    const shared2 = await makeAlc("1003", "shared_acc");
    const personal = await makeAlc("1004", "personal_user");
    const noHandle = await makeAlc("1005", null);

    const meta = fakeMeta({
      alpha: discovery("alpha", [
        { id: "m1", timestamp: hoursAgo(1), media_type: "VIDEO", media_product_type: "REELS", permalink: "https://www.instagram.com/reel/AAA/", like_count: 10, comments_count: 2 },
        { id: "m2", timestamp: hoursAgo(50), media_type: "IMAGE", media_product_type: "FEED", permalink: "https://www.instagram.com/p/BBB/", like_count: 4, comments_count: 0 },
      ]),
      shared_acc: discovery("shared_acc", [{ id: "s1", timestamp: hoursAgo(2), media_type: "CAROUSEL_ALBUM", media_product_type: "FEED", permalink: "https://www.instagram.com/p/CCC/" }]),
      personal_user: { status: 400, body: { error: { message: "Invalid user id", code: 110, error_subcode: 2207013 } } },
    });

    const run = await runInstagramSync({ trigger: "MANUAL", config: cfg, fetchImpl: meta.impl, concurrency: 2, pauseMs: 0 });
    expect(run.status).toBe("COMPLETED");
    expect(meta.calls.sort()).toEqual(["alpha", "personal_user", "shared_acc"]);
    expect(run).toMatchObject({ accountsChecked: 3, accountsOk: 2, accountsNotTrackable: 1, accountsFailed: 0, newPosts: 4 });

    expect(await SocialPost.countDocuments({ alcId: alpha._id })).toBe(2);
    expect(await SocialPost.countDocuments({ alcId: shared1._id })).toBe(1);
    expect(await SocialPost.countDocuments({ alcId: shared2._id })).toBe(1);
    const reel = await SocialPost.findOne({ externalId: "m1" }).lean();
    expect(reel).toMatchObject({ productType: "REELS", likeCount: 10, publishedDate: istDay(new Date(hoursAgo(1))) });

    const statuses = Object.fromEntries((await ALC.find().lean()).map((a) => [a.alcCode, a.instagramSync?.status]));
    expect(statuses).toEqual({ "1001": "OK", "1002": "OK", "1003": "OK", "1004": "NOT_PROFESSIONAL", "1005": "NO_HANDLE" });
    void personal;
    void noHandle;
  });

  it("is idempotent: re-running skips recently checked accounts and never duplicates posts", async () => {
    await makeAlc("2001", "alpha");
    const meta = fakeMeta({ alpha: discovery("alpha", [{ id: "m1", timestamp: hoursAgo(1), media_type: "IMAGE", media_product_type: "FEED" }]) });
    await runInstagramSync({ trigger: "CRON", config: cfg, fetchImpl: meta.impl });
    const second = await runInstagramSync({ trigger: "CRON", config: cfg, fetchImpl: meta.impl });
    expect(second.accountsChecked).toBe(0);
    expect(meta.calls).toEqual(["alpha"]);

    // Forced re-check (interval 0) updates counts without duplicating.
    const meta2 = fakeMeta({ alpha: discovery("alpha", [{ id: "m1", timestamp: hoursAgo(1), media_type: "IMAGE", media_product_type: "FEED", like_count: 99 }]) });
    const third = await runInstagramSync({ trigger: "CRON", config: cfg, fetchImpl: meta2.impl, minIntervalMinutes: 0 });
    expect(third.newPosts).toBe(0);
    expect(await SocialPost.countDocuments()).toBe(1);
    expect((await SocialPost.findOne().lean())?.likeCount).toBe(99);
  });

  it("re-checks personal accounts once a day, professional ones on the normal interval", async () => {
    await makeAlc("2101", "pro_acc");
    await makeAlc("2102", "personal_acc");
    await ALC.updateOne({ alcCode: "2101" }, { $set: { "instagramSync.status": "OK", "instagramSync.lastCheckedAt": new Date(Date.now() - 3 * 3600_000) } });
    await ALC.updateOne({ alcCode: "2102" }, { $set: { "instagramSync.status": "NOT_PROFESSIONAL", "instagramSync.lastCheckedAt": new Date(Date.now() - 3 * 3600_000) } });
    const meta = fakeMeta({ pro_acc: discovery("pro_acc", []), personal_acc: discovery("personal_acc", []) });
    await runInstagramSync({ trigger: "CRON", config: cfg, fetchImpl: meta.impl, minIntervalMinutes: 120 });
    expect(meta.calls).toEqual(["pro_acc"]);
  });

  it("re-checks accounts that have not posted today sooner than those that already posted", async () => {
    const env = { a: process.env.INSTAGRAM_RECHECK_MINUTES, b: process.env.INSTAGRAM_PENDING_RECHECK_MINUTES };
    process.env.INSTAGRAM_RECHECK_MINUTES = "120";
    process.env.INSTAGRAM_PENDING_RECHECK_MINUTES = "45";
    try {
      const posted = await makeAlc("2201", "posted_acc");
      await makeAlc("2202", "waiting_acc");
      const hourAgo = new Date(Date.now() - 60 * 60_000);
      await ALC.updateMany({ alcCode: { $in: ["2201", "2202"] } }, { $set: { "instagramSync.status": "OK", "instagramSync.lastCheckedAt": hourAgo } });
      const now = new Date();
      await SocialPost.create({ platform: "INSTAGRAM", alcId: posted._id, externalId: "m-today", accountHandle: "posted_acc", publishedAt: now, publishedDate: istDay(now), firstSeenAt: now, lastSeenAt: now });
      const meta = fakeMeta({ posted_acc: discovery("posted_acc", []), waiting_acc: discovery("waiting_acc", []) });
      await runInstagramSync({ trigger: "CRON", config: cfg, fetchImpl: meta.impl });
      expect(meta.calls).toEqual(["waiting_acc"]);
    } finally {
      if (env.a === undefined) delete process.env.INSTAGRAM_RECHECK_MINUTES;
      else process.env.INSTAGRAM_RECHECK_MINUTES = env.a;
      if (env.b === undefined) delete process.env.INSTAGRAM_PENDING_RECHECK_MINUTES;
      else process.env.INSTAGRAM_PENDING_RECHECK_MINUTES = env.b;
    }
  });

  it("stops on rate limits without marking accounts as checked", async () => {
    await makeAlc("3001", "alpha");
    await makeAlc("3002", "beta");
    const meta = fakeMeta({
      alpha: { status: 400, body: { error: { message: "Application request limit reached", code: 4 } } },
      beta: { status: 400, body: { error: { message: "Application request limit reached", code: 4 } } },
    });
    const run = await runInstagramSync({ trigger: "CRON", config: cfg, fetchImpl: meta.impl, concurrency: 1 });
    expect(run.status).toBe("STOPPED");
    expect(run.stopReason).toMatch(/rate limit/i);
    expect(meta.calls.length).toBe(1);
    expect(await ALC.countDocuments({ "instagramSync.lastCheckedAt": { $ne: null } })).toBe(0);
  });

  it("pauses when Meta reports high app usage", async () => {
    await makeAlc("4001", "alpha");
    await makeAlc("4002", "beta");
    const meta = fakeMeta({
      alpha: { ...discovery("alpha", []), usage: { call_count: 90, total_cputime: 5, total_time: 5 } },
      beta: discovery("beta", []),
    });
    const run = await runInstagramSync({ trigger: "CRON", config: cfg, fetchImpl: meta.impl, concurrency: 1 });
    expect(meta.calls).toEqual(["alpha"]);
    expect(run.stopReason).toMatch(/usage at 90%/);
    expect(run.remaining).toBe(1);
  });

  it("only syncs ALCs inside the given scope", async () => {
    await makeAlc("5001", "alpha", "Nagpur");
    await makeAlc("5002", "beta", "Wardha");
    const meta = fakeMeta({ alpha: discovery("alpha", []), beta: discovery("beta", []) });
    await runInstagramSync({ trigger: "MANUAL", config: cfg, fetchImpl: meta.impl, scope: { district: { $in: ["Nagpur"] } } });
    expect(meta.calls).toEqual(["alpha"]);
  });
});

describe("Daily tracking", () => {
  it("shows today's Instagram posts and merges DCU checks for both platforms", async () => {
    const poster = await makeAlc("6001", "alpha");
    const quiet = await makeAlc("6002", "quiet");
    const personal = await makeAlc("6003", "personal_user");
    await makeAlc("6004", "never_checked", "Wardha");
    // All four have a Facebook Page too (a platform without a link would show as "no account").
    await ALC.updateMany({ alcCode: { $in: ["6001", "6002", "6003", "6004"] } }, { $set: { facebook: { url: "https://www.facebook.com/somepage", status: "VALID" } } });

    const meta = fakeMeta({
      alpha: discovery("alpha", [{ id: "m1", timestamp: new Date().toISOString(), media_type: "VIDEO", media_product_type: "REELS", permalink: "https://www.instagram.com/reel/X1/", like_count: 3 }]),
      quiet: discovery("quiet", []),
      personal_user: { status: 400, body: { error: { message: "Invalid user id", code: 110 } } },
    });
    await runInstagramSync({ trigger: "MANUAL", config: cfg, fetchImpl: meta.impl, scope: { district: "Nagpur" } });

    // Before any DCU checks: Facebook is "to check" for everyone.
    let data = await getDailyTracking({ date: today, page: 1, pageSize: 50 }, {});
    let byCode = Object.fromEntries(data.items.map((r) => [r.alcCode, r]));
    expect(byCode["6001"]).toMatchObject({ status: "POSTED", instagram: { status: "POSTED", source: "API" }, facebook: { status: "NOT_CHECKED" } });
    expect(byCode["6001"].instagram.posts[0]).toMatchObject({ productType: "REELS", permalink: "https://www.instagram.com/reel/X1/", likeCount: 3 });
    expect(byCode["6002"]).toMatchObject({ status: "TO_CHECK", instagram: { status: "NO_POST_YET" } });
    expect(byCode["6003"]).toMatchObject({ status: "TO_CHECK", instagram: { status: "NOT_TRACKABLE" } });
    expect(byCode["6004"]).toMatchObject({ status: "TO_CHECK", instagram: { status: "NOT_CHECKED" } });
    expect(data.summary).toMatchObject({ total: 4, posted: 1, toCheck: 3, notPosted: 0, instagramPosted: 1, facebookPosted: 0, reels: 1 });
    expect(data.items[0].week).toHaveLength(7);

    // DCU checks: quiet posted on Facebook; personal account checked by hand on both platforms.
    const by = new mongoose.Types.ObjectId();
    const check = (alcId: mongoose.Types.ObjectId, platform: "FACEBOOK" | "INSTAGRAM", status: "POSTED" | "NOT_POSTED" | "UNAVAILABLE", postUrl: string | null = null) =>
      ManualCheck.create({ alcId, platform, date: today, status, postUrl, checkedBy: by, checkedByEmail: "dcu@x.org", checkedAt: new Date() });
    await check(quiet._id, "FACEBOOK", "POSTED", "https://www.facebook.com/quiet/posts/1");
    await check(personal._id, "INSTAGRAM", "NOT_POSTED");
    await check(personal._id, "FACEBOOK", "NOT_POSTED");
    await check(poster._id, "FACEBOOK", "UNAVAILABLE");
    // A DCU "not posted" never overrides a post the API actually found.
    await check(poster._id, "INSTAGRAM", "NOT_POSTED");

    data = await getDailyTracking({ date: today, page: 1, pageSize: 50 }, {});
    byCode = Object.fromEntries(data.items.map((r) => [r.alcCode, r]));
    expect(byCode["6001"]).toMatchObject({ status: "POSTED", instagram: { status: "POSTED", source: "API" }, facebook: { status: "UNAVAILABLE", source: "MANUAL" } });
    expect(byCode["6002"]).toMatchObject({ status: "POSTED", facebook: { status: "POSTED", source: "MANUAL", manual: { postUrl: "https://www.facebook.com/quiet/posts/1" } } });
    expect(byCode["6003"]).toMatchObject({ status: "NOT_POSTED", instagram: { status: "NOT_POSTED", source: "MANUAL" } });
    expect(data.summary).toMatchObject({ posted: 2, notPosted: 1, toCheck: 1, facebookPosted: 1 });

    const toCheck = await getDailyTracking({ date: today, status: "TO_CHECK", page: 1, pageSize: 50 }, {});
    expect(toCheck.items.map((r) => r.alcCode)).toEqual(["6004"]);
    const scoped = await getDailyTracking({ date: today, page: 1, pageSize: 50 }, { district: { $in: ["Wardha"] } });
    expect(scoped.items.map((r) => r.alcCode)).toEqual(["6004"]);
  });

  it("treats a confirmed missing account as 'no account', not 'to check'", async () => {
    await ALC.create({
      alcCode: "6101",
      alcName: "No FB",
      district: "Nagpur",
      facebook: { status: "MISSING", adminConfirmed: true },
      instagram: { status: "MISSING", adminConfirmed: true },
    });
    const data = await getDailyTracking({ date: today, page: 1, pageSize: 50 }, {});
    expect(data.items[0]).toMatchObject({ status: "NO_DATA", instagram: { status: "NO_ACCOUNT" }, facebook: { status: "NO_ACCOUNT" } });
  });
});
