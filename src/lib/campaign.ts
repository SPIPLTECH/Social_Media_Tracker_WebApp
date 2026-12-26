/**
 * Campaign hashtag rule: a post counts as "Posted" only when its text (Instagram/Facebook caption,
 * YouTube title or description) has at least one campaign hashtag. Any one, two or all of them is fine;
 * case does not matter (#missionaiready = #MissionAIReady).
 *
 * CAMPAIGN_HASHTAGS overrides the list (comma separated, with or without "#"); "NONE" counts every post.
 * The result is stored on each post (`campaign`) when it is synced, so a change applies to posts
 * synced afterwards (and to older ones after `npm run backfill:campaign`).
 */

export const DEFAULT_CAMPAIGN_HASHTAGS = ["AISobatShikuya", "VidarbhaAIAwareness", "MissionAIReady"];

export function campaignHashtags(): string[] {
  const raw = process.env.CAMPAIGN_HASHTAGS?.trim();
  if (!raw) return DEFAULT_CAMPAIGN_HASHTAGS;
  if (raw.toUpperCase() === "NONE") return [];
  return raw
    .split(",")
    .map((t) => t.trim().replace(/^#/, ""))
    .filter(Boolean);
}

/** False when the hashtag rule is switched off (every post counts). */
export const campaignRuleOn = () => campaignHashtags().length > 0;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** True when any of the texts contains a campaign hashtag as a whole tag (#MissionAIReady, not #MissionAIReadyX). */
export function isCampaignPost(...texts: (string | null | undefined)[]): boolean {
  const tags = campaignHashtags();
  if (!tags.length) return true;
  const rx = new RegExp(`#(?:${tags.map(escape).join("|")})(?![\\p{L}\\p{N}_])`, "iu");
  return texts.some((t) => !!t && rx.test(t));
}

/** Mongo filter for posts that count as campaign posts. */
export const campaignPostFilter = (): { campaign?: true } => (campaignRuleOn() ? { campaign: true } : {});
