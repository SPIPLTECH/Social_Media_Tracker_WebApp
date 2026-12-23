import type { QueryFilter } from "mongoose";
import { ALC, type ALCDoc } from "@/models/ALC";
import type { NormalizedLink } from "@/lib/social-links";

export type ProfileField = "facebook" | "instagram";

/** Build the stored social profile subdocument from a normalised link. */
export function profileFromLink(link: NormalizedLink, source: "IMPORT" | "ADMIN") {
  return {
    url: link.url,
    raw: link.raw,
    handle: link.handle,
    dedupeKey: link.dedupeKey,
    status: link.status,
    issues: link.issues,
    alternateUrls: link.alternateUrls,
    source,
    adminConfirmed: false,
    confirmedBy: null,
    confirmedAt: null,
  };
}

/** Dedupe keys used by more than one ALC, per platform. */
export async function getSharedKeys(): Promise<{ facebook: string[]; instagram: string[] }> {
  const groupBy = (field: ProfileField) =>
    ALC.aggregate<{ _id: string }>([
      { $match: { [`${field}.dedupeKey`]: { $type: "string" } } },
      { $group: { _id: `$${field}.dedupeKey`, n: { $sum: 1 } } },
      { $match: { n: { $gt: 1 } } },
      { $project: { _id: 1 } },
    ]);
  const [fb, ig] = await Promise.all([groupBy("facebook"), groupBy("instagram")]);
  return { facebook: fb.map((d) => d._id), instagram: ig.map((d) => d._id) };
}

/** Mongo filter matching a profile that still needs admin attention. */
export function profileNeedsReviewFilter(field: ProfileField, sharedKeys: string[]): QueryFilter<ALCDoc>[] {
  return [
    { [`${field}.status`]: { $in: ["NEEDS_REVIEW", "INVALID"] } },
    { [`${field}.status`]: "MISSING", [`${field}.adminConfirmed`]: { $ne: true } },
    ...(sharedKeys.length ? [{ [`${field}.dedupeKey`]: { $in: sharedKeys }, [`${field}.adminConfirmed`]: { $ne: true } }] : []),
  ];
}

export function requiresReviewFilter(shared: { facebook: string[]; instagram: string[] }): QueryFilter<ALCDoc> {
  return { $or: [...profileNeedsReviewFilter("facebook", shared.facebook), ...profileNeedsReviewFilter("instagram", shared.instagram)] };
}

interface ProfileLike {
  status?: string | null;
  adminConfirmed?: boolean | null;
  dedupeKey?: string | null;
}

export function profileNeedsReview(p: ProfileLike | null | undefined, sharedKeys: Set<string>): boolean {
  if (!p) return true;
  if (p.status === "NEEDS_REVIEW" || p.status === "INVALID") return true;
  if (p.adminConfirmed) return false;
  if (p.status === "MISSING") return true;
  return !!p.dedupeKey && sharedKeys.has(p.dedupeKey);
}

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
