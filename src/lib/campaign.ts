/**
 * Optional campaign hashtag rule - OFF by default: every post counts as "Posted".
 *
 * Setting CAMPAIGN_HASHTAGS (comma separated, with or without "#", e.g.
 * "AISobatShikuya,VidarbhaAIAwareness,MissionAIReady") switches it on: a post then counts only when its
 * text (Instagram/Facebook caption, YouTube title or description) has at least one of them, in any case.
 * The flag is stored on each post (`campaign`) when it is synced; `npm run backfill:campaign` updates older posts.
 */

export function campaignHashtags(): string[] {
  const raw = process.env.CAMPAIGN_HASHTAGS?.trim();
  if (!raw || raw.toUpperCase() === "NONE") return [];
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

/** First day of the campaign (CAMPAIGN_START_DATE=YYYY-MM-DD); nothing before it is counted or shown. */
export function campaignStart(): string {
  const d = process.env.CAMPAIGN_START_DATE?.trim();
  return d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : "0000-00-00";
}
