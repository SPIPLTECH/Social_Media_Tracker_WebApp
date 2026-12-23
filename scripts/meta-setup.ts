/**
 * Verify the Meta API configuration and fill in what can be discovered from the token.
 *
 *   npm run meta:setup                      # check token, find Instagram account, test Business Discovery
 *   npm run meta:setup -- --test someuser   # also test against a specific Instagram username
 *
 * Needs only META_ACCESS_TOKEN in .env. If META_IG_BUSINESS_ACCOUNT_ID is empty and exactly one
 * Instagram Business account is linked to the token's Pages, it is written into .env automatically.
 * Token values are never printed.
 */
import "dotenv/config";
import { readFileSync, writeFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import { parseArgs } from "node:util";
import { connectDB, disconnectDB } from "../src/lib/db";
import { fetchBusinessDiscovery, getMetaConfig } from "../src/lib/meta";
import { ALC } from "../src/models/ALC";

const REQUIRED = ["instagram_basic", "instagram_manage_insights", "pages_read_engagement", "pages_show_list"];

async function graph<T>(path: string, token: string, version: string): Promise<T> {
  const url = new URL(`https://graph.facebook.com/${version}/${path}`);
  url.searchParams.set("access_token", token);
  const secret = process.env.META_APP_SECRET?.trim();
  if (secret) url.searchParams.set("appsecret_proof", createHmac("sha256", secret).update(token).digest("hex"));
  const res = await fetch(url);
  const body = (await res.json()) as T & { error?: { message: string; code: number } };
  if (body.error) throw new Error(`${path.split("?")[0]}: ${body.error.message} (code ${body.error.code})`);
  return body;
}

function setEnvValue(key: string, value: string) {
  const text = readFileSync(".env", "utf8");
  const next = new RegExp(`^${key}=.*$`, "m").test(text) ? text.replace(new RegExp(`^${key}=.*$`, "m"), `${key}=${value}`) : `${text.trimEnd()}\n${key}=${value}\n`;
  writeFileSync(".env", next);
}

async function main() {
  const { values } = parseArgs({ options: { test: { type: "string" } } });
  const token = process.env.META_ACCESS_TOKEN?.trim();
  const version = process.env.META_GRAPH_API_VERSION?.trim() || "v23.0";
  if (!token) throw new Error("META_ACCESS_TOKEN is empty in .env. Generate a System User token first (README → Meta API setup, step 3).");

  const me = await graph<{ id: string; name: string }>("me?fields=id,name", token, version);
  console.log(`✓ Token works - acting as "${me.name}" (${me.id})`);

  const perms = await graph<{ data: { permission: string; status: string }[] }>("me/permissions", token, version).catch(() => ({ data: [] }));
  const granted = new Set(perms.data.filter((p) => p.status === "granted").map((p) => p.permission));
  const missing = REQUIRED.filter((p) => !granted.has(p));
  if (perms.data.length && missing.length) console.log(`✗ Missing permissions: ${missing.join(", ")} - regenerate the token with them`);
  else if (perms.data.length) console.log(`✓ Permissions: ${REQUIRED.join(", ")}`);

  const pages = await graph<{ data: { id: string; name: string; instagram_business_account?: { id: string; username?: string } }[] }>(
    "me/accounts?fields=name,instagram_business_account{id,username}&limit=100",
    token,
    version,
  );
  const igAccounts = pages.data.filter((p) => p.instagram_business_account);
  console.log(`  Pages visible to the token: ${pages.data.map((p) => p.name).join(", ") || "none"}`);
  if (!igAccounts.length) throw new Error("No Instagram Business account is linked to these Pages. Link your Instagram account to the Page in Meta Business Suite, and assign both to the system user.");
  for (const p of igAccounts) console.log(`  Instagram account: @${p.instagram_business_account!.username ?? "?"} → ${p.instagram_business_account!.id} (Page: ${p.name})`);

  let igId = process.env.META_IG_BUSINESS_ACCOUNT_ID?.trim();
  if (!igId) {
    if (igAccounts.length === 1) {
      igId = igAccounts[0].instagram_business_account!.id;
      setEnvValue("META_IG_BUSINESS_ACCOUNT_ID", igId);
      process.env.META_IG_BUSINESS_ACCOUNT_ID = igId;
      console.log(`✓ Wrote META_IG_BUSINESS_ACCOUNT_ID=${igId} to .env`);
    } else {
      throw new Error("Several Instagram accounts found - copy the one to query with into META_IG_BUSINESS_ACCOUNT_ID and re-run.");
    }
  } else {
    console.log(`✓ META_IG_BUSINESS_ACCOUNT_ID is set (${igId})`);
  }

  const cfg = getMetaConfig()!;
  let handle = values.test;
  if (!handle) {
    await connectDB();
    const sample = await ALC.findOne({ isActive: true, "instagram.handle": { $type: "string" }, "instagram.status": "VALID" }, { "instagram.handle": 1 }).lean();
    handle = sample?.instagram?.handle ?? igAccounts[0].instagram_business_account!.username;
  }
  if (!handle) return;
  const result = await fetchBusinessDiscovery(cfg, handle, { mediaLimit: 3 });
  if (result.ok) {
    console.log(`✓ Business Discovery works: @${result.account.username} - ${result.account.followers_count ?? "?"} followers, latest post ${result.account.media[0]?.timestamp ?? "none"}`);
  } else if (result.kind === "NOT_PROFESSIONAL") {
    console.log(`✓ API call works; @${handle} is a personal account or not found (it will show as "Can't track"). Try --test <business username>.`);
  } else {
    throw new Error(`Business Discovery failed for @${handle}: ${result.message}`);
  }
  console.log("\nAll set. Restart the app and use Daily Tracking → Check now.");
}

main()
  .catch((err) => {
    console.error(`✗ ${err instanceof Error ? err.message : err}`);
    process.exitCode = 1;
  })
  .finally(() => disconnectDB());
