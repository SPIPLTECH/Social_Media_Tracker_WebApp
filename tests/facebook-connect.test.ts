import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import { connectDB, disconnectDB } from "@/lib/db";
import { ALC } from "@/models/ALC";
import { SocialPost } from "@/models/SocialPost";
import { decryptSecret, encryptSecret, signValue, verifySignedValue } from "@/lib/secret-box";
import { connectAlcPage, dialogUrl, matchPage, type ConnectConfig } from "@/services/facebook-connect";
import { runFacebookGraphSync } from "@/services/facebook-graph-sync";

const TEST_URI = process.env.MONGODB_URI_TEST ?? "mongodb://127.0.0.1:27017/alc_tracking_test";
process.env.AUTH_SECRET ||= "test-auth-secret-at-least-32-characters-long";
const cfg: ConnectConfig = { appId: "123", appSecret: "app-secret", configId: null, redirectUri: "https://app.example/api/facebook/callback", version: "v23.0" };

/** Fake Graph API for the OAuth exchange and me/accounts. */
function fakeOAuth(pages: { id: string; name: string; username?: string }[]) {
  const calls: string[] = [];
  const impl = (async (input: string | URL) => {
    const url = new URL(String(input));
    calls.push(url.pathname);
    if (url.pathname.endsWith("/oauth/access_token")) {
      const long = url.searchParams.get("grant_type") === "fb_exchange_token";
      return Response.json({ access_token: long ? "long-user-token" : "short-user-token" });
    }
    if (url.pathname.endsWith("/me/accounts")) return Response.json({ data: pages.map((p) => ({ ...p, access_token: `page-token-${p.id}` })) });
    return Response.json({ error: { message: "unexpected" } }, { status: 400 });
  }) as typeof fetch;
  return { impl, calls };
}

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

/** Fake Graph API where me/accounts is empty (Page managed through a Business portfolio). */
function fakeBusinessPageOAuth(pageId: string, name: string) {
  return (async (input: string | URL) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/oauth/access_token")) return Response.json({ access_token: url.searchParams.get("grant_type") ? "long-user-token" : "short-user-token" });
    if (url.pathname.endsWith("/me/accounts")) return Response.json({ data: [] });
    if (url.pathname.endsWith("/debug_token")) return Response.json({ data: { granular_scopes: [{ scope: "pages_show_list", target_ids: [pageId] }, { scope: "pages_read_engagement", target_ids: [pageId] }] } });
    if (url.pathname.endsWith(`/${pageId}`)) return Response.json({ id: pageId, name, access_token: `page-token-${pageId}` });
    return Response.json({ error: { message: "unexpected" } }, { status: 400 });
  }) as typeof fetch;
}

describe("secret box", () => {
  it("encrypts tokens and rejects tampered signatures", () => {
    const box = encryptSecret("EAAB-secret");
    expect(box).not.toContain("EAAB");
    expect(decryptSecret(box)).toBe("EAAB-secret");
    const signed = signValue("state:alc:123");
    expect(verifySignedValue(signed)).toBe("state:alc:123");
    expect(verifySignedValue(signed.replace("state", "evil1"))).toBeNull();
    expect(verifySignedValue(`${signed}x`)).toBeNull();
  });
});

describe("Connect Facebook Page", () => {
  it("builds the dialog with scopes, or a Login for Business configuration", () => {
    expect(dialogUrl(cfg, "s1")).toContain("scope=pages_show_list%2Cpages_read_engagement");
    const withConfig = dialogUrl({ ...cfg, configId: "cfg42" }, "s1");
    expect(withConfig).toContain("config_id=cfg42");
    expect(withConfig).not.toContain("scope=");
  });

  it("matches the Page by id or username against the ALC's registered link", () => {
    const pages = [
      { id: "111", name: "Other", access_token: "t1" },
      { id: "222", name: "Soft Poly", username: "softpolycomputeracadamy788", access_token: "t2" },
    ];
    expect(matchPage(pages, ["https://www.facebook.com/softpolycomputeracadamy788/"])?.id).toBe("222");
    expect(matchPage(pages, ["https://www.facebook.com/profile.php?id=111"])?.id).toBe("111");
    expect(matchPage(pages, ["https://www.facebook.com/someoneelse"])).toBeNull();
  });

  it("stores only the matching Page's token, encrypted", async () => {
    const alc = await ALC.create({ alcCode: "14210047", alcName: "Soft Poly", district: "Nagpur", facebook: { url: "https://www.facebook.com/profile.php?id=61598011979751", status: "VALID" } });
    const fb = fakeOAuth([
      { id: "999", name: "Personal side page" },
      { id: "61598011979751", name: "Soft Poly Computer Academy" },
    ]);
    const r = await connectAlcPage(String(alc._id), "auth-code", cfg, fb.impl);
    expect(r).toMatchObject({ ok: true, pageName: "Soft Poly Computer Academy" });
    const saved = await ALC.findById(alc._id).select("+facebookConnection.tokenEnc").lean();
    expect(saved?.facebookConnection).toMatchObject({ pageId: "61598011979751", status: "CONNECTED" });
    expect(saved?.facebookConnection?.tokenEnc).not.toContain("page-token");
    expect(decryptSecret(saved!.facebookConnection!.tokenEnc!)).toBe("page-token-61598011979751");
    // Normal reads never include the token.
    expect((await ALC.findById(alc._id).lean())?.facebookConnection?.tokenEnc).toBeUndefined();
  });

  it("uses the single Page chosen in Facebook's dialog even if its id differs from the link (new Pages)", async () => {
    // New-style Page: link shows the profile id, Meta returns the Page id.
    const alc = await ALC.create({ alcCode: "14210050", alcName: "New Page", district: "Nagpur", facebook: { url: "https://www.facebook.com/profile.php?id=61596453201431", status: "VALID" } });
    const r = await connectAlcPage(String(alc._id), "auth-code", cfg, fakeOAuth([{ id: "1355702270968127", name: "CourseRanger" }]).impl);
    expect(r).toMatchObject({ ok: true, pageName: "CourseRanger" });
    expect((await ALC.findById(alc._id).lean())?.facebookConnection?.pageId).toBe("1355702270968127");
  });

  it("finds a Page managed through a Business portfolio (not listed by me/accounts)", async () => {
    const alc = await ALC.create({ alcCode: "14210051", alcName: "Business Page", district: "Nagpur", facebook: { url: "https://www.facebook.com/profile.php?id=61596453201431", status: "VALID" } });
    const r = await connectAlcPage(String(alc._id), "auth-code", cfg, fakeBusinessPageOAuth("1355702270968127", "CourseRanger"));
    expect(r).toMatchObject({ ok: true, pageName: "CourseRanger" });
    const saved = await ALC.findById(alc._id).select("+facebookConnection.tokenEnc").lean();
    expect(decryptSecret(saved!.facebookConnection!.tokenEnc!)).toBe("page-token-1355702270968127");
  });

  it("refuses several Pages when none matches the ALC's link", async () => {
    const alc = await ALC.create({ alcCode: "14210048", alcName: "X", district: "Nagpur", facebook: { url: "https://www.facebook.com/realpage", status: "VALID" } });
    const r = await connectAlcPage(String(alc._id), "auth-code", cfg, fakeOAuth([{ id: "5", name: "Wrong Page", username: "wrongpage" }, { id: "6", name: "Other Page" }]).impl);
    expect(r).toMatchObject({ ok: false, reason: "NO_MATCH", pages: ["Wrong Page", "Other Page"] });
    expect((await ALC.findById(alc._id).lean())?.facebookConnection?.status ?? null).toBeNull();
  });

  it("the Facebook sync reads a connected Page with its own token", async () => {
    await ALC.create({
      alcCode: "14210049",
      alcName: "Connected",
      district: "Nagpur",
      facebook: { url: "https://www.facebook.com/connectedpage", status: "VALID" },
      facebookConnection: { pageId: "777", pageName: "Connected", tokenEnc: encryptSecret("connected-page-token"), status: "CONNECTED", connectedAt: new Date() },
    });
    const calls: { path: string; token: string | null }[] = [];
    const graph = (async (input: string | URL) => {
      const url = new URL(String(input));
      calls.push({ path: url.pathname, token: url.searchParams.get("access_token") });
      if (url.pathname.includes("me/accounts")) return Response.json({ data: [] });
      if (url.pathname.includes("/777/posts")) return Response.json({ data: [{ id: "777_1", created_time: new Date().toISOString(), permalink_url: "https://www.facebook.com/777/posts/1" }] });
      return Response.json({ error: { code: 10, message: "Page Public Content Access" } }, { status: 400 });
    }) as typeof fetch;
    const r = await runFacebookGraphSync({ config: { token: "system-token", version: "v23.0", appSecret: null }, fetchImpl: graph, minIntervalMinutes: 0 });
    expect(r).toMatchObject({ pagesOk: 1, newPosts: 1 });
    expect(calls.find((c) => c.path.includes("/777/posts"))?.token).toBe("connected-page-token");
  });
});
