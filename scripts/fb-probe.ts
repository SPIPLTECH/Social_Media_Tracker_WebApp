/**
 * Pilot: can a plain headless browser (no login, no stealth, no proxies) read the latest public
 * posts of an ALC's Facebook *Page*? Opens a few Pages, records what is visible and compares it
 * with the latest post Apify found. Read-only: writes nothing to the database.
 *
 *   npm run fb:probe -- [--count 5] [--recent] [--all]
 *     --recent: Pages whose latest post is from the last 3 days
 *     --all:    every ALC Facebook link (Page or profile), to measure blocking and classify Page vs profile
 */
import "dotenv/config";
import { mkdirSync } from "node:fs";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { connectDB, disconnectDB } from "../src/lib/db";
import { ALC } from "../src/models/ALC";
import { SocialPost } from "../src/models/SocialPost";

const OUT = "D:\\.tmp-alc\\fbprobe";
const POST_LINK = /\/(posts|videos|reel|photos?)\/|permalink\.php|story_fbid=|\/photo\/?\?fbid=/;

async function main() {
  const { values } = parseArgs({ options: { count: { type: "string", default: "5" }, recent: { type: "boolean", default: false }, all: { type: "boolean", default: false } } });
  await connectDB();
  const recentIds = values.recent
    ? await SocialPost.distinct("alcId", { platform: "FACEBOOK", publishedAt: { $gte: new Date(Date.now() - 3 * 86400_000) } })
    : null;
  // Default: real Page addresses only (visible to Apify, not share links, not profile.php ids).
  // --all: every usable Facebook link, to measure blocking and classify Page vs personal profile.
  const filter: Record<string, unknown> = values.all
    ? { isActive: true, "facebook.url": { $type: "string" }, "facebook.status": { $ne: "INVALID" } }
    : {
        isActive: true,
        ...(recentIds ? { _id: { $in: recentIds } } : {}),
        "facebookSync.status": "OK",
        "facebook.url": { $regex: "^https://www\\.facebook\\.com/(?!share/|profile\\.php|people/|p/)[^/?#]+/?$" },
      };
  const alcs = await ALC.find(filter, { alcCode: 1, alcName: 1, "facebook.url": 1, "facebook.resolvedUrl": 1 })
    .limit(values.all ? 1000 : Number(values.count))
    .lean();

  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  // Ask for English so post times read "5h" / "1d" instead of the regional language.
  const context = await browser.newContext({ locale: "en-US", timezoneId: "Asia/Kolkata", viewport: { width: 1280, height: 1600 }, extraHTTPHeaders: { "Accept-Language": "en-US,en;q=0.9" } });

  for (const [i, a] of alcs.entries()) {
    const url = a.facebook!.resolvedUrl || a.facebook!.url!;
    const page = await context.newPage();
    const result: Record<string, unknown> = { alc: `${a.alcCode} ${a.alcName}`, url };
    try {
      const res = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
      result.http = res?.status();
      await page.waitForTimeout(6000);
      await page.keyboard.press("Escape").catch(() => {}); // the "log in to see more" pop-up a visitor can close
      await page.waitForTimeout(1500);
      result.finalUrl = page.url();
      result.title = await page.title();
      const text = await page.evaluate(() => document.body.innerText);
      result.loginWall = /\/login|checkpoint/.test(page.url()) || /You must log in to continue|Log in to continue/i.test(text);
      // Personal profiles are titled "Name (@user) • Facebook, Connect with friends"; Pages "Name | City | Facebook".
      result.kind = /Connect with friends/i.test(String(result.title)) ? "PROFILE" : result.loginWall ? "UNKNOWN" : "PAGE";
      const links = await page.$$eval("a[href]", (els) => els.map((e) => ({ href: (e as HTMLAnchorElement).href, label: (e.getAttribute("aria-label") || e.textContent || "").trim().slice(0, 60) })));
      const posts = links.filter((l) => POST_LINK.test(l.href));
      result.postLinks = posts.length;
      result.firstPosts = [...new Map(posts.map((p) => [p.href.split("?")[0], p])).values()].slice(0, 4).map((p) => `${p.label || "-"} | ${p.href.split("?")[0]}`);
      await page.screenshot({ path: `${OUT}\\${i + 1}-${a.alcCode}.png` });
    } catch (err) {
      result.error = err instanceof Error ? err.message.split("\n")[0] : String(err);
    }
    const latest = await SocialPost.findOne({ alcId: a._id, platform: "FACEBOOK" }).sort({ publishedAt: -1 }).select("publishedAt permalink").lean();
    result.apifyLatest = latest ? `${latest.publishedAt.toISOString()} | ${latest.permalink}` : null;
    const key = (u: string) => (u.match(/pfbid\w+|\d{9,}/) ?? [u])[0];
    result.matchesApify = latest?.permalink ? (result.firstPosts as string[] | undefined)?.some((f) => f.includes(key(latest.permalink!))) ?? false : null;
    result.title = String(result.title ?? "").slice(0, 60);
    console.log(JSON.stringify(result));
    await page.close();
    await new Promise((r) => setTimeout(r, 4000)); // gentle: one page at a time
  }
  await browser.close();
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => disconnectDB());
