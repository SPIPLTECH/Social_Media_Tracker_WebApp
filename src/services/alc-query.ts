import { ALC } from "@/models/ALC";
import type { ListAlcQuery } from "@/lib/validation/alc";
import { escapeRegex, getSharedKeys, profileNeedsReview, profileNeedsReviewFilter, requiresReviewFilter } from "./alc-helpers";

/** Build the Mongo filter for the ALC list / export from validated query params. */
export async function buildAlcFilter(query: ListAlcQuery, scope: Record<string, unknown>) {
  const shared = await getSharedKeys();
  const and: Record<string, unknown>[] = [];
  if (Object.keys(scope).length) and.push(scope);
  if (query.active !== "all") and.push({ isActive: query.active === "true" });
  if (query.q) {
    const rx = new RegExp(escapeRegex(query.q), "i");
    and.push({ $or: [{ alcCode: rx }, { alcName: rx }, { originalExcelId: query.q }] });
  }
  if (query.district) and.push(query.district === "__none__" ? { district: null } : { district: query.district });

  // Link-status filter covers all three platforms; review and shared-link checks apply to Facebook/Instagram.
  const statusFields = query.platform ? [query.platform === "FACEBOOK" ? "facebook" : query.platform === "INSTAGRAM" ? "instagram" : "youtube"] : ["facebook", "instagram", "youtube"];
  const fields = query.platform === "FACEBOOK" ? (["facebook"] as const) : query.platform === "INSTAGRAM" ? (["instagram"] as const) : query.platform === "YOUTUBE" ? ([] as const) : (["facebook", "instagram"] as const);
  if (query.linkStatus) and.push({ $or: statusFields.map((f) => ({ [`${f}.status`]: query.linkStatus })) });
  if (query.review) {
    and.push(
      query.platform === "YOUTUBE"
        ? { "youtube.status": { $in: ["NEEDS_REVIEW", "INVALID"] } }
        : query.platform
          ? { $or: profileNeedsReviewFilter(fields[0]!, shared[fields[0]!]) }
          : requiresReviewFilter(shared),
    );
  }
  if (query.shared && fields.length) {
    and.push({ $or: fields.map((f) => ({ [`${f}.dedupeKey`]: { $in: shared[f] } })) });
  }
  return { filter: and.length ? { $and: and } : {}, shared };
}

export type AlcListItem = Awaited<ReturnType<typeof listAlcs>>["items"][number];

export async function listAlcs(query: ListAlcQuery, scope: Record<string, unknown>) {
  const { filter, shared } = await buildAlcFilter(query, scope);
  const fbShared = new Set(shared.facebook);
  const igShared = new Set(shared.instagram);
  const sortDir = query.order === "asc" ? 1 : -1;

  const [docs, total] = await Promise.all([
    ALC.find(filter, { originalImport: 0 })
      .sort({ [query.sort]: sortDir, _id: 1 })
      .skip((query.page - 1) * query.pageSize)
      .limit(query.pageSize)
      .collation({ locale: "en", strength: 2 })
      .lean(),
    ALC.countDocuments(filter),
  ]);

  return {
    items: docs.map((d) => ({
      _id: String(d._id),
      alcCode: d.alcCode,
      alcName: d.alcName,
      district: d.district ?? null,
      isActive: d.isActive,
      facebook: { url: d.facebook?.url ?? null, status: d.facebook?.status ?? "MISSING", shared: !!d.facebook?.dedupeKey && fbShared.has(d.facebook.dedupeKey), adminConfirmed: !!d.facebook?.adminConfirmed },
      instagram: { url: d.instagram?.url ?? null, status: d.instagram?.status ?? "MISSING", shared: !!d.instagram?.dedupeKey && igShared.has(d.instagram.dedupeKey), adminConfirmed: !!d.instagram?.adminConfirmed },
      youtube: { url: d.youtube?.url ?? null, status: d.youtube?.status ?? "MISSING", shared: false, adminConfirmed: false },
      requiresReview: profileNeedsReview(d.facebook, fbShared) || profileNeedsReview(d.instagram, igShared),
    })),
    total,
    page: query.page,
    pageSize: query.pageSize,
    totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
  };
}

/** Counts used by the ALC list header and filter options. */
export async function alcMeta(scope: Record<string, unknown>) {
  const shared = await getSharedKeys();
  const base = { ...scope, isActive: true };
  const [total, inactive, districts, reviewCount, fbStatus, igStatus, ytStatus] = await Promise.all([
    ALC.countDocuments(base),
    ALC.countDocuments({ ...scope, isActive: false }),
    ALC.distinct("district", scope),
    ALC.countDocuments({ $and: [base, requiresReviewFilter(shared)] }),
    ALC.aggregate([{ $match: base }, { $group: { _id: "$facebook.status", n: { $sum: 1 } } }]),
    ALC.aggregate([{ $match: base }, { $group: { _id: "$instagram.status", n: { $sum: 1 } } }]),
    ALC.aggregate([{ $match: base }, { $group: { _id: "$youtube.status", n: { $sum: 1 } } }]),
  ]);
  const toMap = (rows: { _id: string; n: number }[]) => Object.fromEntries(rows.map((r) => [r._id, r.n]));
  return {
    totalActive: total,
    inactive,
    requiresReview: reviewCount,
    districts: (districts as (string | null)[]).filter((d): d is string => !!d).sort(),
    hasUnassignedDistrict: (districts as (string | null)[]).some((d) => !d),
    facebookStatus: toMap(fbStatus),
    instagramStatus: toMap(igStatus),
    youtubeStatus: toMap(ytStatus),
  };
}
