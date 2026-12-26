import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import { connectDB, disconnectDB } from "@/lib/db";
import { ALC } from "@/models/ALC";
import { SocialPost } from "@/models/SocialPost";
import { SyncRun } from "@/models/SyncRun";
import { ManualCheck } from "@/models/ManualCheck";
import type { MetaConfig } from "@/lib/meta";
import { isCampaignPost } from "@/lib/campaign";
import { runInstagramSync } from "@/services/instagram-sync";
import { dayStatus, getDailyTracking, rowStatus } from "@/services/tracking";
import { alcPerformance } from "@/services/overview";
import { istDay } from "@/lib/dates";

const TEST_URI = process.env.MONGODB_URI_TEST ?? "mongodb://127.0.0.1:27017/alc_tracking_test";
const cfg: MetaConfig = { token: "test-token", igUserId: "17841400000000000", version: "v23.0", appSecret: "app-secret" };
const today = istDay();

function fakeMeta(media: Record<string, object[]>) {
  return (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    const username = /business_discovery\.username\(([^)]+)\)/.exec(url.searchParams.get("fields") ?? "")?.[1] ?? "";
    const body = { business_discovery: { username, name: username, followers_count: 1, media_count: 1, media: { data: media[username] ?? [] } }, id: cfg.igUserId };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

const makeAlc = (code: string, handle: string) =>
  ALC.create({
    alcCode: code,
    alcName: `Centre ${code}`,
    district: "Nagpur",
    instagram: { url: `https://www.instagram.com/${handle}/`, raw: handle, handle, dedupeKey: `ig:user:${handle}`, status: "VALID" },
  });

beforeAll(async () => {
  if (!/test/i.test(TEST_URI)) throw new Error("Refusing to run: test database name must contain 'test'");
  process.env.CAMPAIGN_HASHTAGS = "AISobatShikuya,VidarbhaAIAwareness,MissionAIReady";
  await connectDB(TEST_URI);
  await Promise.all([ALC.syncIndexes(), SocialPost.syncIndexes(), SyncRun.syncIndexes(), ManualCheck.syncIndexes()]);
});
beforeEach(async () => {
  process.env.CAMPAIGN_HASHTAGS = "AISobatShikuya,VidarbhaAIAwareness,MissionAIReady";
  await Promise.all([ALC.deleteMany({}), SocialPost.deleteMany({}), SyncRun.deleteMany({}), ManualCheck.deleteMany({})]);
});
afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await disconnectDB();
});

describe("campaign hashtags", () => {
  it("accepts any one, two or all three hashtags, in any case", () => {
    expect(isCampaignPost("Today's class #AISobatShikuya")).toBe(true);
    expect(isCampaignPost("#vidarbhaaiawareness")).toBe(true);
    expect(isCampaignPost("Learn AI!\n#MissionAIReady #AISobatShikuya")).toBe(true);
    expect(isCampaignPost("#AISobatShikuya #VidarbhaAIAwareness #MISSIONAIREADY.")).toBe(true);
    expect(isCampaignPost(null, "description has #MissionAIReady")).toBe(true);
  });

  it("rejects posts without them, partial tags and plain words", () => {
    expect(isCampaignPost("Happy birthday!")).toBe(false);
    expect(isCampaignPost(null, undefined)).toBe(false);
    expect(isCampaignPost("MissionAIReady without hash")).toBe(false);
    expect(isCampaignPost("#MissionAIReadyNow")).toBe(false);
    expect(isCampaignPost("#Mission AIReady")).toBe(false);
  });

  it("is off unless CAMPAIGN_HASHTAGS is set, and the list can be changed", () => {
    delete process.env.CAMPAIGN_HASHTAGS;
    expect(isCampaignPost("anything")).toBe(true);
    process.env.CAMPAIGN_HASHTAGS = "NONE";
    expect(isCampaignPost("anything")).toBe(true);
    process.env.CAMPAIGN_HASHTAGS = "#NewTag, Other";
    expect(isCampaignPost("#newtag")).toBe(true);
    expect(isCampaignPost("#MissionAIReady")).toBe(false);
  });

  it("a day with posts but no hashtag is NO_HASHTAG and counts as not posted", () => {
    expect(dayStatus(today, today, 0, { status: "OK", lastSuccessAt: new Date() }, 2)).toBe("NO_HASHTAG");
    expect(dayStatus(today, today, 1, { status: "OK", lastSuccessAt: new Date() }, 2)).toBe("POSTED");
    expect(rowStatus("NO_HASHTAG", "NO_POST_YET")).toBe("NOT_POSTED");
  });
});

describe("campaign rule end to end", () => {
  it("only posts with a campaign hashtag count as Posted and in the totals", async () => {
    await makeAlc("7001", "tagged");
    await makeAlc("7002", "untagged");
    const ts = new Date().toISOString();
    const fetchImpl = fakeMeta({
      tagged: [
        { id: "t1", timestamp: ts, media_type: "IMAGE", caption: "AI workshop today #aisobatshikuya #MissionAIReady", like_count: 5 },
        { id: "t2", timestamp: ts, media_type: "IMAGE", caption: "Diwali wishes", like_count: 9 },
      ],
      untagged: [{ id: "u1", timestamp: ts, media_type: "IMAGE", caption: "Admission open", like_count: 2 }],
    });
    await runInstagramSync({ trigger: "MANUAL", config: cfg, fetchImpl });

    expect(await SocialPost.countDocuments({ campaign: true })).toBe(1);

    const data = await getDailyTracking({ date: today, page: 1, pageSize: 50 }, {});
    const by = Object.fromEntries(data.items.map((r) => [r.alcCode, r]));
    expect(by["7001"]).toMatchObject({ status: "POSTED", instagram: { status: "POSTED" } });
    expect(by["7001"].instagram.posts.map((p) => p.campaign).sort()).toEqual([false, true]);
    expect(by["7002"]).toMatchObject({ status: "NOT_POSTED", instagram: { status: "NO_HASHTAG", source: "API" } });
    expect(data.summary).toMatchObject({ posted: 1, instagramPosted: 1, totalPosts: 1 });

    const perf = Object.fromEntries((await alcPerformance({}, null)).items.map((a) => [a.alcCode, a]));
    expect(perf["7001"]).toMatchObject({ posts: 1, instagramPosts: 1, likes: 5 });
    expect(perf["7002"]).toMatchObject({ posts: 0 });

    // Adding the hashtag later (caption edited) makes it count on the next sync.
    await runInstagramSync({
      trigger: "MANUAL",
      config: cfg,
      minIntervalMinutes: 0,
      fetchImpl: fakeMeta({ untagged: [{ id: "u1", timestamp: ts, media_type: "IMAGE", caption: "Admission open #VidarbhaAIAwareness" }] }),
    });
    const after = await getDailyTracking({ date: today, page: 1, pageSize: 50 }, {});
    expect(after.items.find((r) => r.alcCode === "7002")).toMatchObject({ status: "POSTED", instagram: { status: "POSTED" } });
  });
});
