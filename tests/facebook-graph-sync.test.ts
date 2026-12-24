import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import { connectDB, disconnectDB } from "@/lib/db";
import { ALC } from "@/models/ALC";
import { SocialPost } from "@/models/SocialPost";
import { pageRef, resolveShareLink, runFacebookGraphSync, WAITING_FOR_PPCA, type FacebookGraphConfig } from "@/services/facebook-graph-sync";

const TEST_URI = process.env.MONGODB_URI_TEST ?? "mongodb://127.0.0.1:27017/alc_tracking_test";
const cfg: FacebookGraphConfig = { token: "user-token", version: "v23.0", appSecret: null };

/** Fake Graph API: routes by the first path segment (the Page ref) or "me/accounts". */
function fakeGraph(routes: Record<string, { status?: number; body: unknown }>) {
  const calls: { path: string; token: string }[] = [];
  const impl = (async (input: string | URL) => {
    const url = new URL(String(input));
    const path = url.pathname.replace(/^\/v[\d.]+\//, "");
    calls.push({ path, token: url.searchParams.get("access_token") ?? "" });
    const key = path.startsWith("me/accounts") ? "me/accounts" : decodeURIComponent(path.split("/")[0]);
    const r = routes[key] ?? { status: 400, body: { error: { code: 100, message: "Unsupported get request" } } };
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { impl, calls };
}

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const makeAlc = (code: string, url: string) => ALC.create({ alcCode: code, alcName: `Centre ${code}`, district: "Nagpur", facebook: { url, status: "VALID" } });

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

describe("pageRef", () => {
  it("turns Facebook links into Graph API Page refs", () => {
    expect(pageRef("https://www.facebook.com/profile.php?id=61598011979751")).toBe("61598011979751");
    expect(pageRef("https://www.facebook.com/indiancomputernagpur")).toBe("indiancomputernagpur");
    expect(pageRef("https://www.facebook.com/@Yashcomputeredu/")).toBe("Yashcomputeredu");
    expect(pageRef("https://www.facebook.com/people/Edutech-Comp/61560014923577/")).toBe("61560014923577");
    expect(pageRef("https://www.facebook.com/p/Edutech-Comp-61560014923577/")).toBe("61560014923577");
    expect(pageRef("https://www.facebook.com/share/1AQeswuVaW/")).toBeNull();
    expect(pageRef("https://www.facebook.com/reel/1846056033008333/")).toBeNull();
    expect(pageRef("not a url")).toBeNull();
  });
});

describe("resolveShareLink", () => {
  it("follows the share redirect to the Page address only", async () => {
    const redirect = (async () =>
      new Response(null, { status: 302, headers: { location: "https://www.facebook.com/profile.php?id=61585757197914&rdid=x&share_url=y" } })) as unknown as typeof fetch;
    expect(await resolveShareLink("https://www.facebook.com/share/1AQeswuVaW/", redirect)).toBe("https://www.facebook.com/profile.php?id=61585757197914");
    const vanity = (async () => new Response(null, { status: 302, headers: { location: "https://www.facebook.com/supernovangp/?mibextid=1" } })) as unknown as typeof fetch;
    expect(await resolveShareLink("https://www.facebook.com/share/abc/", vanity)).toBe("https://www.facebook.com/supernovangp");
    expect(await resolveShareLink("https://www.facebook.com/supernovangp", vanity)).toBeNull();
  });
});

describe("Facebook Graph sync", () => {
  it("reads managed Pages with a Page token and stores today's posts", async () => {
    const a = await makeAlc("3001", "https://www.facebook.com/profile.php?id=1355702270968127");
    const api = fakeGraph({
      "me/accounts": { body: { data: [{ id: "1355702270968127", username: "courseranger", access_token: "page-token" }] } },
      "1355702270968127": { body: { data: [{ id: "1355702270968127_1", created_time: hoursAgo(1), permalink_url: "https://www.facebook.com/reel/1/", status_type: "added_video" }] } },
    });
    const r = await runFacebookGraphSync({ config: cfg, fetchImpl: api.impl, minIntervalMinutes: 0 });
    expect(r).toMatchObject({ pagesChecked: 1, pagesOk: 1, newPosts: 1 });
    expect(api.calls.find((c) => c.path.startsWith("1355702270968127"))?.token).toBe("page-token");
    expect((await ALC.findById(a._id).lean())?.facebookSync?.status).toBe("OK");
    expect(await SocialPost.countDocuments({ platform: "FACEBOOK", source: "META_API" })).toBe(1);
  });

  it("marks Pages that need PPCA as waiting for Meta approval", async () => {
    const a = await makeAlc("3002", "https://www.facebook.com/indiancomputernagpur");
    const api = fakeGraph({
      "me/accounts": { body: { data: [] } },
      indiancomputernagpur: { status: 400, body: { error: { code: 10, message: "(#10) This endpoint requires the 'pages_read_engagement' permission or the 'Page Public Content Access' feature." } } },
    });
    const r = await runFacebookGraphSync({ config: cfg, fetchImpl: api.impl, minIntervalMinutes: 0 });
    expect(r.waitingForApproval).toBe(1);
    const doc = await ALC.findById(a._id).lean();
    expect(doc?.facebookSync).toMatchObject({ status: "ERROR", error: WAITING_FOR_PPCA });
  });

  it("treats 'missing permissions' as waiting for approval, and an unknown Page as not found", async () => {
    const waiting = await makeAlc("3007", "https://www.facebook.com/somepage");
    const gone = await makeAlc("3008", "https://www.facebook.com/deletedpage");
    const api = fakeGraph({
      "me/accounts": { body: { data: [] } },
      somepage: { status: 400, body: { error: { code: 100, message: "Unsupported get request. Object with ID 'somepage' does not exist, cannot be loaded due to missing permissions, or does not support this operation." } } },
      deletedpage: { status: 400, body: { error: { code: 803, message: "(#803) Some of the aliases you requested do not exist: deletedpage" } } },
    });
    await runFacebookGraphSync({ config: cfg, fetchImpl: api.impl, minIntervalMinutes: 0 });
    expect((await ALC.findById(waiting._id).lean())?.facebookSync).toMatchObject({ status: "ERROR", error: WAITING_FOR_PPCA });
    expect((await ALC.findById(gone._id).lean())?.facebookSync?.status).toBe("NO_DATA");
  });

  it("flags share links for the DCU and stops on rate limits", async () => {
    const share = await makeAlc("3003", "https://www.facebook.com/share/1AQeswuVaW/");
    await makeAlc("3004", "https://www.facebook.com/pageone");
    await makeAlc("3005", "https://www.facebook.com/pagetwo");
    const api = fakeGraph({ "me/accounts": { body: { data: [] } }, pageone: { status: 400, body: { error: { code: 4, message: "Application request limit reached" } } } });
    const r = await runFacebookGraphSync({ config: cfg, fetchImpl: api.impl, minIntervalMinutes: 0 });
    expect(r.status).toBe("STOPPED");
    expect(api.calls.some((c) => c.path.startsWith("pagetwo"))).toBe(false);
    expect((await ALC.findById(share._id).lean())?.facebookSync?.error).toMatch(/Page link/);
  });

  it("does not count a post twice when another source already recorded it", async () => {
    const a = await makeAlc("3006", "https://www.facebook.com/pagethree");
    const at = hoursAgo(2);
    await SocialPost.create({ platform: "FACEBOOK", alcId: a._id, externalId: "apify-123", accountHandle: "pagethree", permalink: "https://www.facebook.com/reel/9/", publishedAt: new Date(at), publishedDate: at.slice(0, 10), source: "APIFY", firstSeenAt: new Date(), lastSeenAt: new Date() });
    const api = fakeGraph({ "me/accounts": { body: { data: [] } }, pagethree: { body: { data: [{ id: "p3_9", created_time: at, permalink_url: "https://www.facebook.com/reel/9/" }] } } });
    const r = await runFacebookGraphSync({ config: cfg, fetchImpl: api.impl, minIntervalMinutes: 0 });
    expect(r.newPosts).toBe(0);
    expect(await SocialPost.countDocuments({ alcId: a._id })).toBe(1);
  });
});
