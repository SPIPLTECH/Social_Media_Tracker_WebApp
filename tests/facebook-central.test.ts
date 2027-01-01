import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import { connectDB, disconnectDB } from "@/lib/db";
import { ALC } from "@/models/ALC";
import { FacebookCentral, FacebookPageInbox } from "@/models/FacebookCentral";
import { normalizeLink } from "@/lib/social-links";
import { decryptSecret } from "@/lib/secret-box";
import { centralStatus, linkInboxPage, syncCentralPages } from "@/services/facebook-central";

process.env.AUTH_SECRET ||= "test-auth-secret-at-least-32-characters-long";
const TEST_URI = process.env.MONGODB_URI_TEST ?? "mongodb://127.0.0.1:27017/alc_tracking_test";

/** Fake Graph API for the central account: token exchange, debug_token, me, me/accounts (2 result pages). */
function fakeGraph(pages: object[][], opts: { badToken?: boolean } = {}) {
  const calls: string[] = [];
  const impl = (async (input: string | URL) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/v23.0/", "");
    calls.push(path);
    const json = (body: unknown, status = 200) => Response.json(body, { status });
    if (path === "oauth/access_token") return json({ access_token: "long-lived" });
    if (path === "debug_token") return json({ data: { expires_at: Math.floor(Date.now() / 1000) + 60 * 86400 } });
    if (opts.badToken) return json({ error: { message: "Invalid OAuth access token", code: 190 } }, 400);
    if (path === "me") return json({ id: "u1", name: "Mkcl Vidarbha East" });
    if (path === "me/accounts") {
      const i = url.searchParams.get("after") ? Number(url.searchParams.get("after")) : 0;
      return json({ data: pages[i] ?? [], ...(i + 1 < pages.length ? { paging: { next: "x", cursors: { after: String(i + 1) } } } : {}) });
    }
    return json({ error: { message: "unexpected" } }, 400);
  }) as typeof fetch;
  return { impl, calls };
}

const alcWithFb = (code: string, url: string | null, extra: Record<string, unknown> = {}) =>
  ALC.create({ alcCode: code, alcName: `Centre ${code}`, district: "Nagpur", ...(url ? { facebook: { ...normalizeLink("FACEBOOK", url), source: "IMPORT" } } : {}), ...extra });

beforeAll(async () => {
  if (!/test/i.test(TEST_URI)) throw new Error("Refusing to run: test database name must contain 'test'");
  await connectDB(TEST_URI);
  await Promise.all([ALC.syncIndexes(), FacebookCentral.syncIndexes(), FacebookPageInbox.syncIndexes()]);
});
beforeEach(async () => {
  process.env.FB_APP_ID = "app1";
  process.env.FB_APP_SECRET = "secret1";
  process.env.FB_CENTRAL_USER_TOKEN = "short-token";
  await Promise.all([ALC.deleteMany({}), FacebookCentral.deleteMany({}), FacebookPageInbox.deleteMany({})]);
});
afterAll(async () => {
  delete process.env.FB_CENTRAL_USER_TOKEN;
  await mongoose.connection.dropDatabase();
  await disconnectDB();
});

describe("Facebook central account", () => {
  it("stores a long-lived token, links matching Pages across result pages and lists the rest", async () => {
    const byUsername = await alcWithFb("8001", "https://www.facebook.com/vidyacomputers");
    const byPageId = await alcWithFb("8002", "https://www.facebook.com/profile.php?id=61500000000001", { facebookPageId: "222" });
    await alcWithFb("8003", "https://www.facebook.com/profile.php?id=61500000000002");
    const g = fakeGraph([
      [{ id: "111", name: "Vidya Computers", username: "VidyaComputers", access_token: "pt-111" }],
      [
        { id: "222", name: "Page Two", access_token: "pt-222" },
        { id: "333", name: "New-style Page", access_token: "pt-333" },
      ],
    ]);
    const r = await syncCentralPages({ fetchImpl: g.impl });
    expect(r).toEqual({ status: "OK", pages: 3, linked: 2, pending: 1 });

    const central = await FacebookCentral.findOne({ key: "central" }).select("+tokenEnc").lean();
    expect(central?.accountName).toBe("Mkcl Vidarbha East");
    expect(decryptSecret(central!.tokenEnc!)).toBe("long-lived");
    expect(central?.tokenExpiresAt?.getTime()).toBeGreaterThan(Date.now() + 59 * 86400_000);

    const a1 = await ALC.findById(byUsername._id).select("+facebookConnection.tokenEnc").lean();
    expect(a1?.facebookConnection).toMatchObject({ pageId: "111", status: "CONNECTED" });
    expect(decryptSecret(a1!.facebookConnection!.tokenEnc!)).toBe("pt-111");
    expect((await ALC.findById(byPageId._id).lean())?.facebookConnection).toMatchObject({ pageId: "222", status: "CONNECTED" });

    const status = await centralStatus();
    expect(status.pending.map((p) => p.pageId)).toEqual(["333"]);
    expect(status.expiringSoon).toBe(false);

    // Within 30 minutes nothing is re-read unless forced or the token setting changes.
    expect(await syncCentralPages({ fetchImpl: g.impl })).toEqual({ status: "SKIPPED" });
  });

  it("lets an admin link a waiting Page to an ALC in their districts only", async () => {
    const target = await alcWithFb("8101", "https://www.facebook.com/profile.php?id=61500000000009");
    const other = await alcWithFb("8102", null, { district: "Wardha" });
    await syncCentralPages({ fetchImpl: fakeGraph([[{ id: "444", name: "Soft Poly Computer Academy", access_token: "pt-444" }]]).impl });

    const denied = await linkInboxPage("444", String(other._id), { district: { $in: ["Nagpur"] } }, { email: "dcu@x.org" } as never);
    expect(denied.ok).toBe(false);
    const done = await linkInboxPage("444", String(target._id), { district: { $in: ["Nagpur"] } }, { email: "dcu@x.org" } as never);
    expect(done).toMatchObject({ ok: true, alcCode: "8101", pageName: "Soft Poly Computer Academy" });
    const saved = await ALC.findById(target._id).select("+facebookConnection.tokenEnc").lean();
    expect(decryptSecret(saved!.facebookConnection!.tokenEnc!)).toBe("pt-444");
    expect(saved?.facebookPageId).toBe("444");
    expect((await centralStatus()).pending).toHaveLength(0);
    expect((await linkInboxPage("444", String(target._id), {}, { email: "x" } as never)).ok).toBe(false);
  });

  it("re-activates an expired Page connection and reports a rejected token", async () => {
    const a = await alcWithFb("8201", "https://www.facebook.com/x", { facebookConnection: { pageId: "555", pageName: "Old", status: "EXPIRED" } });
    await syncCentralPages({ fetchImpl: fakeGraph([[{ id: "555", name: "Old", access_token: "pt-new" }]]).impl });
    expect((await ALC.findById(a._id).lean())?.facebookConnection?.status).toBe("CONNECTED");

    await FacebookCentral.deleteMany({});
    process.env.FB_CENTRAL_USER_TOKEN = "another-token";
    expect(await syncCentralPages({ fetchImpl: fakeGraph([], { badToken: true }).impl })).toEqual({ status: "NOT_CONFIGURED" });
    expect((await centralStatus()).lastError).toMatch(/not accepted/);
  });
});

describe("unlinking a wrong Page", () => {
  it("removes the link and puts the Page back in the waiting list", async () => {
    const { unlinkPage } = await import("@/services/facebook-central");
    const a = await alcWithFb("8301", null);
    await syncCentralPages({ fetchImpl: fakeGraph([[{ id: "777", name: "Wrong Page", access_token: "pt-777" }]]).impl });
    await linkInboxPage("777", String(a._id), {}, { email: "dcu@x.org" } as never);
    expect((await centralStatus()).pending).toHaveLength(0);
    expect(await unlinkPage(String(a._id), {}, { email: "dcu@x.org" } as never)).toEqual({ ok: true, alcCode: "8301" });
    const saved = await ALC.findById(a._id).lean();
    expect(saved?.facebookConnection?.pageId ?? null).toBeNull();
    expect(saved?.facebookPageId ?? null).toBeNull();
    await syncCentralPages({ fetchImpl: fakeGraph([[{ id: "777", name: "Wrong Page", access_token: "pt-777" }]]).impl });
    expect((await centralStatus()).pending.map((p) => p.pageId)).toEqual(["777"]);
  });
});

describe("waiting Pages by district", () => {
  it("suggests the ALC from a code or name words in the Page name", async () => {
    const { suggestAlc } = await import("@/services/facebook-central");
    const id = () => new mongoose.Types.ObjectId();
    const alcs = [
      { _id: id(), alcCode: "64210065", alcName: "AYUSH COMPUTER INSTITUTE", district: "Gadchiroli" },
      { _id: id(), alcCode: "64210084", alcName: '" SHREE " COMPUTER INSTITUTE', district: "Gadchiroli" },
      { _id: id(), alcCode: "44210189", alcName: "SHREE COMPUTER INSTITUTE", district: "Bhandara" },
      { _id: id(), alcCode: "14210283", alcName: "Bright Computer Academy", district: "Nagpur" },
    ];
    expect(suggestAlc("Ayush Computer Institute-MKCL ALC 64210065", alcs)?.alcCode).toBe("64210065");
    expect(suggestAlc("Shree Computer Institute, Gadchiroli, AI सोबत शिकूया", alcs)?.alcCode).toBe("64210084");
    expect(suggestAlc("Random Page", alcs)).toBeNull();
  });

  it("links a Page automatically when its name contains the ALC code, and shows a DCU only their district's Pages", async () => {
    const a = await alcWithFb("64210065", "https://www.facebook.com/profile.php?id=100067532226630", { district: "Gadchiroli" });
    await alcWithFb("14210999", null, { alcName: "Bright Computer Academy", district: "Nagpur" });
    await syncCentralPages({
      fetchImpl: fakeGraph([
        [
          { id: "901", name: "Ayush Computer Institute-MKCL ALC 64210065", access_token: "pt-901" },
          { id: "902", name: "Bright Computer Academy Nagpur", access_token: "pt-902" },
          { id: "903", name: "Some Gadchiroli Page", access_token: "pt-903" },
        ],
      ]).impl,
    });
    expect((await ALC.findById(a._id).lean())?.facebookConnection).toMatchObject({ pageId: "901", status: "CONNECTED" });
    const nagpur = await centralStatus({ scope: { district: { $in: ["Nagpur"] } } });
    expect(nagpur.pending.map((p) => p.pageId)).toEqual(["902"]);
    expect(nagpur.pending[0].suggestedAlc).toMatch(/^14210999/);
    const all = await centralStatus({ allDistricts: true });
    expect(all.pending.map((p) => p.pageId).sort()).toEqual(["902", "903"]);
  });
});
