import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import { connectDB, disconnectDB } from "@/lib/db";
import { ALC } from "@/models/ALC";
import { SocialPost } from "@/models/SocialPost";
import { ManualCheck } from "@/models/ManualCheck";
import { addDays, istDay, istDayStart } from "@/lib/dates";
import { homePath, navItems, viewMode } from "@/lib/roles";
import { alcPerformance, districtOverview, trackingCalendar } from "@/services/overview";

delete process.env.CAMPAIGN_HASHTAGS; // hashtag rule off (default); tested in campaign.test.ts
const TEST_URI = process.env.MONGODB_URI_TEST ?? "mongodb://127.0.0.1:27017/alc_tracking_test";
const today = istDay();

async function alc(code: string, district: string) {
  return ALC.create({
    alcCode: code,
    alcName: `Centre ${code}`,
    district,
    instagram: { handle: `h${code}`, url: `https://www.instagram.com/h${code}/`, status: "VALID" },
    instagramSync: { status: "OK", lastCheckedAt: new Date(), lastSuccessAt: new Date() },
  });
}

async function post(alcId: mongoose.Types.ObjectId, day: string, extra: Record<string, unknown> = {}) {
  const at = new Date(istDayStart(day).getTime() + 6 * 3600_000);
  return SocialPost.create({
    platform: "INSTAGRAM",
    alcId,
    externalId: `${alcId}-${day}-${Math.random()}`,
    accountHandle: "x",
    publishedAt: at,
    publishedDate: day,
    firstSeenAt: at,
    lastSeenAt: at,
    ...extra,
  });
}

beforeAll(async () => {
  if (!/test/i.test(TEST_URI)) throw new Error("Refusing to run: test database name must contain 'test'");
  await connectDB(TEST_URI);
  await Promise.all([ALC.syncIndexes(), SocialPost.syncIndexes(), ManualCheck.syncIndexes()]);
});
beforeEach(async () => {
  await Promise.all([ALC.deleteMany({}), SocialPost.deleteMany({}), ManualCheck.deleteMany({})]);
});
afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await disconnectDB();
});

describe("roles", () => {
  it("routes each login to its own dashboard", () => {
    expect(viewMode({ role: "SUPER_ADMIN" })).toBe("SUPER");
    expect(viewMode({ role: "DISTRICT_ADMIN", assignedDistricts: ["Nagpur", "Wardha"] })).toBe("MRCU");
    expect(viewMode({ role: "DISTRICT_ADMIN", assignedDistricts: ["Nagpur"] })).toBe("DCU");
    expect(homePath({ role: "DISTRICT_ADMIN", assignedDistricts: ["Nagpur"] })).toBe("/dcu");
    expect(homePath({ role: "DISTRICT_ADMIN", assignedDistricts: ["Nagpur", "Wardha"] })).toBe("/dcu");
    expect(navItems(null).map((n) => n.href)).toEqual(["/login"]);
    expect(navItems({ role: "DISTRICT_ADMIN", assignedDistricts: ["Nagpur", "Wardha"] }).map((n) => n.href)).toEqual(["/dcu", "/overview", "/status", "/tracking", "/alcs", "/facebook-pages", "/imports"]);
    expect(navItems({ role: "DISTRICT_ADMIN", assignedDistricts: ["Nagpur"] }).map((n) => n.href)).toEqual(["/dcu", "/tracking", "/alcs", "/facebook-pages", "/imports"]);
  });
});

describe("overview aggregates", () => {
  it("totals posts, views and likes per district and counts who posted today", async () => {
    const a = await alc("9001", "Nagpur");
    const b = await alc("9002", "Nagpur");
    const c = await alc("9003", "Wardha");
    await post(a._id, today, { viewCount: 100, likeCount: 5 });
    await post(a._id, addDays(today, -3), { likeCount: 2 });
    await post(c._id, addDays(today, -40), { viewCount: 999 }); // outside the 30-day window
    // A DCU-confirmed Facebook post counts once.
    await ManualCheck.create({ alcId: b._id, platform: "FACEBOOK", date: today, status: "POSTED", checkedBy: new mongoose.Types.ObjectId(), checkedByEmail: "d@x", checkedAt: new Date() });

    const o = await districtOverview({});
    const nagpur = o.districts.find((d) => d.district === "Nagpur")!;
    const wardha = o.districts.find((d) => d.district === "Wardha")!;
    expect(o.districts.map((d) => d.district).slice(0, 6)).toEqual(["Nagpur", "Gondia", "Gadchiroli", "Bhandara", "Chandrapur", "Wardha"]);
    expect(nagpur).toMatchObject({ alcs: 2, posts: 3, views: 100, likes: 7, postedToday: 2 });
    expect(wardha).toMatchObject({ alcs: 1, posts: 0, views: 0, postedToday: 0 });
    expect(o.totals).toMatchObject({ alcs: 3, posts: 3, postedToday: 2, activeDistricts: 2 });

    const scoped = await districtOverview({ district: { $in: ["Wardha"] } });
    expect(scoped.totals.alcs).toBe(1);
  });

  it("ranks ALCs by activity", async () => {
    const a = await alc("9101", "Nagpur");
    const b = await alc("9102", "Nagpur");
    await post(b._id, today, { viewCount: 10 });
    await post(b._id, addDays(today, -1));
    await post(a._id, addDays(today, -2));
    const p = await alcPerformance({});
    expect(p.items.map((i) => [i.alcCode, i.posts, i.instagramPosts])).toEqual([
      ["9102", 2, 2],
      ["9101", 1, 1],
    ]);
    expect(p.items[0].todayStatus).toBe("POSTED");
  });

  it("builds the month calendar: complete, incomplete, no data and future days", async () => {
    const a = await alc("9201", "Nagpur");
    const b = await alc("9202", "Nagpur");
    const month = today.slice(0, 7);
    await post(a._id, today);
    await post(b._id, today);
    const yesterday = addDays(today, -1);
    if (yesterday.startsWith(month)) await post(a._id, yesterday);

    const cal = await trackingCalendar({}, month);
    const byDay = Object.fromEntries(cal.days.map((d) => [d.day, d]));
    expect(byDay[today]).toMatchObject({ status: "COMPLETE", posted: 2 });
    if (yesterday.startsWith(month)) expect(byDay[yesterday]).toMatchObject({ status: "INCOMPLETE", posted: 1, notPosted: 1 });
    const tomorrow = addDays(today, 1);
    if (tomorrow.startsWith(month)) expect(byDay[tomorrow].status).toBe("FUTURE");

    const single = await trackingCalendar({}, month, String(b._id));
    expect(single.totalAlcs).toBe(1);
  });
});

describe("shared accounts", () => {
  it("count a shared post once in district and overall totals, but for each ALC", async () => {
    const { districtOverview, alcPerformance } = await import("@/services/overview");
    const { ALC } = await import("@/models/ALC");
    const { SocialPost } = await import("@/models/SocialPost");
    const { istDay } = await import("@/lib/dates");
    await Promise.all([ALC.deleteMany({}), SocialPost.deleteMany({})]);
    const a = await ALC.create({ alcCode: "9601", alcName: "A", district: "Nagpur" });
    const b = await ALC.create({ alcCode: "9602", alcName: "B", district: "Nagpur" });
    const c = await ALC.create({ alcCode: "9603", alcName: "C", district: "Wardha" });
    const day = istDay();
    const post = (alcId: import("mongoose").Types.ObjectId, externalId: string, views: number) =>
      SocialPost.create({ platform: "INSTAGRAM", alcId, externalId, accountHandle: "x", publishedAt: new Date(), publishedDate: day, viewCount: views, firstSeenAt: new Date(), lastSeenAt: new Date() });
    await post(a._id, "shared", 100);
    await post(b._id, "shared", 100);
    await post(c._id, "shared", 100);
    await post(a._id, "own", 10);
    const o = await districtOverview({}, null);
    const nagpur = o.districts.find((d) => d.district === "Nagpur")!;
    expect(nagpur).toMatchObject({ posts: 2, views: 110 });
    expect(o.districts.find((d) => d.district === "Wardha")).toMatchObject({ posts: 1, views: 100 });
    expect(o.totals).toMatchObject({ posts: 2, views: 110 });
    const per = Object.fromEntries((await alcPerformance({}, null)).items.map((x) => [x.alcCode, x.posts]));
    expect(per).toMatchObject({ "9601": 2, "9602": 1, "9603": 1 });
  });
});
