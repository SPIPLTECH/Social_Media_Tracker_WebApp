/**
 * Sets the campaign-hashtag flag on posts already saved, from their stored caption/title.
 * New posts get it during the sync; recent posts are refreshed by the sync too.
 *
 *   npm run backfill:campaign            # show what would change
 *   npm run backfill:campaign -- --apply # save it
 */
import "dotenv/config";
import { parseArgs } from "node:util";
import { connectDB, disconnectDB } from "../src/lib/db";
import { SocialPost } from "../src/models/SocialPost";
import { campaignHashtags, isCampaignPost } from "../src/lib/campaign";

async function main() {
  const { values } = parseArgs({ options: { apply: { type: "boolean", default: false } } });
  await connectDB();
  console.log(`Campaign hashtags: ${campaignHashtags().map((t) => `#${t}`).join(", ") || "(rule off - every post counts)"}`);
  const posts = await SocialPost.find({}, { caption: 1, campaign: 1, platform: 1 }).lean();
  const ops = [];
  const tally: Record<string, { tagged: number; untagged: number }> = {};
  for (const p of posts) {
    const campaign = isCampaignPost(p.caption);
    const t = (tally[p.platform] ??= { tagged: 0, untagged: 0 });
    if (campaign) t.tagged++;
    else t.untagged++;
    if (p.campaign !== campaign) ops.push({ updateOne: { filter: { _id: p._id }, update: { $set: { campaign } } } });
  }
  for (const [platform, t] of Object.entries(tally)) console.log(`${platform}: ${t.tagged} with hashtag, ${t.untagged} without`);
  console.log(`${ops.length} of ${posts.length} posts need the flag updated.`);
  if (values.apply && ops.length) {
    const res = await SocialPost.bulkWrite(ops);
    console.log(`Updated ${res.modifiedCount} posts.`);
  } else if (ops.length) console.log("Dry run - add --apply to save.");
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => disconnectDB());
