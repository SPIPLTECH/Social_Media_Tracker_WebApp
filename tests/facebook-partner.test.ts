import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import { connectDB, disconnectDB } from "@/lib/db";
import { ALC } from "@/models/ALC";
import { normalizeLink } from "@/lib/social-links";
import { linkApprovedPartnerPages, linkPartnerPage, requestPartnerAccess } from "@/services/facebook-partner";

const TEST_URI = process.env.MONGODB_URI_TEST ?? "mongodb://127.0.0.1:27017/alc_tracking_test";
const cfg = { token: "sys-token", version: "v23.0", appSecret: null };

/** Fake Graph API: me, me/accounts, client_pages, Page lookups and assignment. */
function fakeGraph(state: { mine: object[]; shared: object[]; lookups?: Record<string, string>; assignFails?: boolean; requestError?: string }) {
  const calls: string[] = [];
  const impl = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/v23.0/", "");
    calls.push(`${init?.method ?? "GET"} ${path}`);
    const json = (body: unknown, status = 200) => Response.json(body, { status });
    if (path === "me") return json({ id: "sys1" });
    if (path === "me/accounts") return json({ data: state.mine });
    if (path.endsWith("/client_pages") && init?.method === "POST") {
      if (state.requestError) return json({ error: { message: state.requestError, code: 100 } }, 400);
      const params = new URLSearchParams(String(init.body));
      expect(params.get("permitted_tasks")).toBe('["ANALYZE"]');
      return json({ access_status: "PENDING" });
    }
    if (path.endsWith("/client_pages")) return json({ data: state.shared });
    if (path.endsWith("/assigned_users")) {
      if (state.assignFails) return json({ error: { message: "Permissions error", code: 200 } }, 400);
      const params = new URLSearchParams(String(init?.body));
      expect(params.get("user")).toBe("sys1");
      expect(params.get("tasks")).toBe('["ANALYZE"]');
      return json({ success: true });
    }
    const id = state.lookups?.[decodeURIComponent(path)];
    return id ? json({ id }) : json({ error: { message: "not found", code: 803 } }, 404);
  }) as typeof fetch;
  return { impl, calls };
}

const alcWithFb = (code: string, url: string) =>
  ALC.create({ alcCode: code, alcName: `Centre ${code}`, district: "Nagpur", facebook: { ...normalizeLink("FACEBOOK", url), source: "IMPORT" } });

beforeAll(async () => {
  if (!/test/i.test(TEST_URI)) throw new Error("Refusing to run: test database name must contain 'test'");
  await connectDB(TEST_URI);
  await ALC.syncIndexes();
});
beforeEach(async () => {
  await ALC.deleteMany({});
});
afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await disconnectDB();
});

describe("Facebook partner access", () => {
  it("links a Page shared with the business and assigns it to the system user", async () => {
    const a = await alcWithFb("7101", "https://www.facebook.com/vidyacomputers");
    const g = fakeGraph({ mine: [], shared: [{ id: "555", name: "Vidya Computers", username: "VidyaComputers" }], lookups: { vidyacomputers: "555" } });
    const r = await linkPartnerPage("7101", { config: cfg, fetchImpl: g.impl });
    expect(r).toEqual({ status: "LINKED", pageName: "Vidya Computers" });
    expect(g.calls).toContain("POST 555/assigned_users");
    const saved = await ALC.findById(a._id).lean();
    expect(saved?.facebook?.resolvedUrl).toBe("https://www.facebook.com/profile.php?id=555");
    expect(saved?.facebookPartner).toMatchObject({ pageId: "555", pageName: "Vidya Computers" });
    expect(saved?.facebookSync?.status).toBe("PENDING");
  });

  it("matches new-style Pages whose profile id differs from the Page id", async () => {
    await alcWithFb("7102", "https://www.facebook.com/profile.php?id=61584955525001");
    const g = fakeGraph({ mine: [], shared: [{ id: "777", name: "Aditya Computers" }], lookups: { "61584955525001": "777" } });
    expect(await linkPartnerPage("7102", { config: cfg, fetchImpl: g.impl })).toMatchObject({ status: "LINKED", pageName: "Aditya Computers" });
  });

  it("reports Pages that are already readable, not shared yet, or not Page links", async () => {
    await alcWithFb("7103", "https://www.facebook.com/ownpage");
    const own = fakeGraph({ mine: [{ id: "900", name: "Own Page", username: "ownpage" }], shared: [] });
    expect(await linkPartnerPage("7103", { config: cfg, fetchImpl: own.impl })).toMatchObject({ status: "ALREADY_LINKED" });
    expect(own.calls.some((c) => c.includes("assigned_users"))).toBe(false);

    await alcWithFb("7104", "https://www.facebook.com/notshared");
    expect(await linkPartnerPage("7104", { config: cfg, fetchImpl: fakeGraph({ mine: [], shared: [{ id: "1", name: "Other" }], lookups: { notshared: "999" } }).impl })).toEqual({ status: "NOT_SHARED" });

    await alcWithFb("7105", "https://www.facebook.com/somebody/posts/12345");
    await ALC.updateOne({ alcCode: "7105" }, { $set: { "facebook.url": "https://www.facebook.com/groups/abc" } });
    expect(await linkPartnerPage("7105", { config: cfg, fetchImpl: fakeGraph({ mine: [], shared: [] }).impl })).toEqual({ status: "NO_PAGE_LINK" });

    expect(await linkPartnerPage("0000", { config: cfg, fetchImpl: fakeGraph({ mine: [], shared: [] }).impl })).toEqual({ status: "ALC_NOT_FOUND" });
    expect(await linkPartnerPage("7104", { config: null })).toEqual({ status: "NOT_CONFIGURED" });
  });

  it("uses the only unclaimed shared Page, and lets the centre choose when there are several", async () => {
    await alcWithFb("7107", "https://www.facebook.com/profile.php?id=61596453201431");
    await ALC.create({ alcCode: "7199", alcName: "Taken", district: "Nagpur", facebookPartner: { pageId: "100", pageName: "Taken Page", linkedAt: new Date() } });
    const one = fakeGraph({ mine: [], shared: [{ id: "100", name: "Taken Page" }, { id: "200", name: "New Page" }] });
    expect(await linkPartnerPage("7107", { config: cfg, fetchImpl: one.impl })).toMatchObject({ status: "LINKED", pageName: "New Page" });

    await alcWithFb("7108", "https://www.facebook.com/profile.php?id=61500000000001");
    const many = fakeGraph({ mine: [], shared: [{ id: "100", name: "Taken Page" }, { id: "200", name: "New Page" }, { id: "300", name: "Third" }, { id: "400", name: "Fourth" }] });
    const r = await linkPartnerPage("7108", { config: cfg, fetchImpl: many.impl });
    expect(r).toEqual({ status: "CHOOSE", pages: [{ id: "300", name: "Third" }, { id: "400", name: "Fourth" }] });
    expect(await linkPartnerPage("7108", { config: cfg, fetchImpl: many.impl, chosenPageId: "400" })).toMatchObject({ status: "LINKED", pageName: "Fourth" });
    // A Page linked to another centre cannot be taken over: the centre keeps its own Page.
    expect(await linkPartnerPage("7108", { config: cfg, fetchImpl: many.impl, chosenPageId: "100" })).toMatchObject({ pageName: "Fourth" });
  });

  it("does not link when the assignment is refused", async () => {
    const a = await alcWithFb("7106", "https://www.facebook.com/refused");
    const g = fakeGraph({ mine: [], shared: [{ id: "321", name: "Refused", username: "refused" }], assignFails: true });
    expect(await linkPartnerPage("7106", { config: cfg, fetchImpl: g.impl })).toMatchObject({ status: "ASSIGN_FAILED" });
    expect((await ALC.findById(a._id).lean())?.facebookPartner?.pageId ?? null).toBeNull();
  });

  it("requests access by Page ID and links the Page once the centre approves", async () => {
    const a = await alcWithFb("7201", "https://www.facebook.com/profile.php?id=61500000000099");
    const before = fakeGraph({ mine: [], shared: [] });
    expect(await requestPartnerAccess("7201", " 1355 7022 7096 8127 ", { config: cfg, fetchImpl: before.impl })).toEqual({ status: "REQUESTED" });
    expect(before.calls).toContain("POST 1119226304158250/client_pages");
    expect((await ALC.findById(a._id).lean())?.facebookPartner).toMatchObject({ requestedPageId: "1355702270968127", pageId: null });

    // The centre approves: the Page now appears in client_pages and the sync links it.
    const after = fakeGraph({ mine: [], shared: [{ id: "1355702270968127", name: "Centre Page" }] });
    expect(await linkApprovedPartnerPages({ config: cfg, fetchImpl: after.impl })).toEqual({ checked: 1, linked: 1 });
    expect((await ALC.findById(a._id).lean())?.facebookPartner).toMatchObject({ pageId: "1355702270968127", pageName: "Centre Page", requestedPageId: "1355702270968127" });
    expect(await linkApprovedPartnerPages({ config: cfg, fetchImpl: after.impl })).toEqual({ checked: 0, linked: 0 });
  });

  it("rejects bad Page IDs and Pages that belong to another centre", async () => {
    await alcWithFb("7202", "https://www.facebook.com/one");
    await alcWithFb("7203", "https://www.facebook.com/two");
    const g = fakeGraph({ mine: [], shared: [] });
    expect(await requestPartnerAccess("7202", "abc", { config: cfg, fetchImpl: g.impl })).toEqual({ status: "BAD_PAGE_ID" });
    expect(await requestPartnerAccess("7202", "123456789", { config: cfg, fetchImpl: g.impl })).toEqual({ status: "REQUESTED" });
    expect(await requestPartnerAccess("7203", "123456789", { config: cfg, fetchImpl: g.impl })).toEqual({ status: "PAGE_TAKEN" });
    const invalid = fakeGraph({ mine: [], shared: [], requestError: "(#100) Param page_id must be a valid page ID" });
    expect(await requestPartnerAccess("7203", "999999999", { config: cfg, fetchImpl: invalid.impl })).toEqual({ status: "BAD_PAGE_ID" });
  });
});

describe("DCU bulk Facebook access request", () => {
  it("requests access for ALCs with a Page ID, skips linked ones and counts those without", async () => {
    const { requestFacebookAccess } = await import("@/services/facebook-partner");
    await ALC.create({ alcCode: "7301", alcName: "With id", district: "Nagpur", facebookPageId: "111111111" });
    await ALC.create({ alcCode: "7302", alcName: "Linked", district: "Nagpur", facebookPageId: "222222222", facebookPartner: { pageId: "222222222" } });
    await ALC.create({ alcCode: "7303", alcName: "No id", district: "Nagpur" });
    await ALC.create({ alcCode: "7304", alcName: "Other district", district: "Wardha", facebookPageId: "333333333" });
    const g = fakeGraph({ mine: [], shared: [] });
    const r = await requestFacebookAccess({ district: { $in: ["Nagpur"] } }, { config: cfg, fetchImpl: g.impl });
    expect(r).toEqual({ requested: 1, linked: 0, failed: [], missingPageId: 1, remaining: 0 });
    expect(g.calls.filter((c) => c === "POST 1119226304158250/client_pages")).toHaveLength(1);
    // A request sent in the last days is not repeated.
    expect(await requestFacebookAccess({ district: { $in: ["Nagpur"] } }, { config: cfg, fetchImpl: g.impl })).toMatchObject({ requested: 0 });
  });
});
