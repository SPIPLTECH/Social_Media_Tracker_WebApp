import { invalidateCache } from "@/lib/memo-cache";
import { Types } from "mongoose";
import { z } from "zod";
import { ALC } from "@/models/ALC";
import { AuditLog } from "@/models/AuditLog";
import { SocialPost } from "@/models/SocialPost";
import { ApiError } from "@/lib/api";
import { isUsableLink, normalizeFacebookLink, normalizeInstagramLink, normalizeLink, type Platform } from "@/lib/social-links";
import type { createAlcSchema, updateAlcSchema } from "@/lib/validation/alc";
import { getSharedKeys, profileFromLink, type ProfileField } from "./alc-helpers";
import { logAudit, type AuditActor } from "./audit";

type CreateInput = z.infer<typeof createAlcSchema>;
type UpdateInput = z.infer<typeof updateAlcSchema>;

const oid = (id: string) => new Types.ObjectId(id);

export async function createAlc(input: CreateInput, actor: AuditActor, request: Request) {
  invalidateCache();
  const links = [
    normalizeFacebookLink(input.facebookUrl),
    normalizeInstagramLink(input.instagramUrl),
    normalizeLink("YOUTUBE", input.youtubeUrl),
  ];
  if (!links.some(isUsableLink)) {
    throw new ApiError(400, "Add at least one social media link (Facebook, Instagram or YouTube)", "VALIDATION_ERROR", [{ path: "links", message: "Add at least one valid social media link" }]);
  }
  const exists = await ALC.exists({ alcCode: new RegExp(`^${input.alcCode}$`, "i") });
  if (exists) throw new ApiError(409, `ALC code ${input.alcCode} already exists`, "DUPLICATE");
  const doc = await ALC.create({
    alcCode: input.alcCode,
    alcName: input.alcName,
    district: input.district,
    memberName: input.memberName,
    email: input.email,
    facebook: profileFromLink(normalizeFacebookLink(input.facebookUrl), "ADMIN"),
    instagram: profileFromLink(normalizeInstagramLink(input.instagramUrl), "ADMIN"),
    youtube: profileFromLink(normalizeLink("YOUTUBE", input.youtubeUrl), "ADMIN"),
    facebookPageId: input.facebookPageId ?? null,
    createdBy: oid(String(actor._id)),
    updatedBy: oid(String(actor._id)),
  });
  await logAudit({ action: "ALC_CREATED", actor, entityType: "ALC", entityId: doc._id, metadata: { alcCode: doc.alcCode }, request });
  return doc;
}

/** `scope` limits district admins to their own ALCs; they also cannot move an ALC to another district. */
export async function updateAlc(id: string, input: UpdateInput, actor: AuditActor & { role?: string; assignedDistricts?: string[] }, request: Request, scope: Record<string, unknown> = {}) {
  invalidateCache();
  const current = await ALC.findOne({ _id: id, ...scope });
  if (!current) throw new ApiError(404, "ALC not found", "NOT_FOUND");
  if (actor.role === "DISTRICT_ADMIN" && input.district !== undefined) {
    const allowed = (actor.assignedDistricts ?? []).map((d) => d.toLowerCase());
    if (!input.district || !allowed.includes(input.district.toLowerCase())) throw new ApiError(403, "You can only assign ALCs to your own district", "FORBIDDEN");
  }

  const changes: { field: string; from: unknown; to: unknown }[] = [];
  const setText = (field: "alcName" | "district" | "memberName" | "email" | "reviewNotes" | "facebookPageId", value: string | null | undefined) => {
    if (value === undefined) return;
    const before = current.get(field) ?? null;
    if (before !== value) {
      changes.push({ field, from: before, to: value });
      current.set(field, value);
    }
  };
  setText("alcName", input.alcName ?? undefined);
  setText("district", input.district);
  setText("memberName", input.memberName);
  setText("email", input.email);
  setText("reviewNotes", input.reviewNotes);
  setText("facebookPageId", input.facebookPageId);

  const setLink = (field: ProfileField, value: string | null | undefined) => {
    if (value === undefined) return;
    const before = current[field]?.raw ?? null;
    if ((before ?? "") === (value ?? "")) return;
    const link = field === "facebook" ? normalizeFacebookLink(value) : normalizeInstagramLink(value);
    changes.push({ field: `${field}.url`, from: current[field]?.url ?? null, to: link.url });
    changes.push({ field: `${field}.status`, from: current[field]?.status ?? null, to: link.status });
    current.set(field, profileFromLink(link, "ADMIN"));
    // A different Instagram account must be re-checked from scratch on the next sync.
    if (field === "instagram") current.set("instagramSync", { status: "PENDING" });
    if (field === "facebook") current.set("facebookSync", { status: "PENDING" });
  };
  setLink("facebook", input.facebookUrl);
  setLink("instagram", input.instagramUrl);

  // YouTube link (no admin confirmation step).
  const extra: [Platform, "youtube", string | null | undefined][] = [["YOUTUBE", "youtube", input.youtubeUrl]];
  for (const [platform, field, value] of extra) {
    if (value === undefined) continue;
    const before = current.get(`${field}.raw`) ?? null;
    if ((before ?? "") === (value ?? "")) continue;
    const link = normalizeLink(platform, value);
    changes.push({ field: `${field}.url`, from: current.get(`${field}.url`) ?? null, to: link.url });
    current.set(field, profileFromLink(link, "ADMIN"));
    if (field === "youtube") current.set("youtubeSync", { status: "PENDING" });
  }

  const confirmed: ProfileField[] = [];
  const confirm = (field: ProfileField, flag: boolean | undefined) => {
    if (flag === undefined) return;
    const p = current[field];
    if (!p) return;
    if (flag) {
      if (p.status === "INVALID") throw new ApiError(400, `Correct the ${field} link before confirming it`, "INVALID_LINK");
      if (p.adminConfirmed) return;
      const fromStatus = p.status;
      // A confirmed share/username link becomes VALID; a confirmed missing link stays MISSING (no profile exists).
      if (p.status === "NEEDS_REVIEW") current.set(`${field}.status`, "VALID");
      current.set(`${field}.adminConfirmed`, true);
      current.set(`${field}.confirmedBy`, oid(String(actor._id)));
      current.set(`${field}.confirmedAt`, new Date());
      changes.push({ field: `${field}.adminConfirmed`, from: false, to: true });
      if (fromStatus !== current[field]!.status) changes.push({ field: `${field}.status`, from: fromStatus, to: current[field]!.status });
      confirmed.push(field);
    } else if (p.adminConfirmed) {
      // Undo a confirmation: re-derive the status from the stored value.
      const link = field === "facebook" ? normalizeFacebookLink(p.raw) : normalizeInstagramLink(p.raw);
      current.set(`${field}.adminConfirmed`, false);
      current.set(`${field}.confirmedBy`, null);
      current.set(`${field}.confirmedAt`, null);
      current.set(`${field}.status`, link.status);
      changes.push({ field: `${field}.adminConfirmed`, from: true, to: false });
    }
  };
  confirm("facebook", input.confirmFacebook);
  confirm("instagram", input.confirmInstagram);

  let activeAction: "ALC_DEACTIVATED" | "ALC_REACTIVATED" | null = null;
  if (input.isActive !== undefined && input.isActive !== current.isActive) {
    changes.push({ field: "isActive", from: current.isActive, to: input.isActive });
    current.isActive = input.isActive;
    activeAction = input.isActive ? "ALC_REACTIVATED" : "ALC_DEACTIVATED";
  }

  if (changes.length === 0) return current;
  current.updatedBy = oid(String(actor._id));
  await current.save();

  const action = activeAction && changes.length === 1 ? activeAction : confirmed.length && changes.every((c) => c.field.includes("adminConfirmed") || c.field.endsWith(".status")) ? "ALC_LINK_CONFIRMED" : "ALC_UPDATED";
  await logAudit({ action, actor, entityType: "ALC", entityId: current._id, changes, metadata: { alcCode: current.alcCode }, request });
  return current;
}

export async function getAlcDetail(id: string, scope: Record<string, unknown>) {
  const alc = await ALC.findOne({ _id: id, ...scope }).lean();
  if (!alc) throw new ApiError(404, "ALC not found", "NOT_FOUND");

  const shared = await getSharedKeys();
  const sharedWith = async (field: ProfileField) => {
    const key = alc[field]?.dedupeKey;
    if (!key || !shared[field].includes(key)) return [];
    const others = await ALC.find({ [`${field}.dedupeKey`]: key, _id: { $ne: alc._id } }, { alcCode: 1, alcName: 1 }).lean();
    return others.map((o) => ({ _id: String(o._id), alcCode: o.alcCode, alcName: o.alcName }));
  };

  const [fbShared, igShared, history, recentPosts] = await Promise.all([
    sharedWith("facebook"),
    sharedWith("instagram"),
    AuditLog.find({ entityType: "ALC", entityId: alc._id }).sort({ createdAt: -1 }).limit(50).lean(),
    SocialPost.find({ alcId: alc._id }, { permalink: 1, productType: 1, mediaType: 1, likeCount: 1, commentsCount: 1, publishedAt: 1, publishedDate: 1, caption: 1 })
      .sort({ publishedAt: -1 })
      .limit(12)
      .lean(),
  ]);

  return {
    alc: { ...alc, _id: String(alc._id) },
    sharedWith: { facebook: fbShared, instagram: igShared },
    recentPosts: recentPosts.map((p) => ({ ...p, _id: String(p._id) })),
    history: history.map((h) => ({
      _id: String(h._id),
      action: h.action,
      actorEmail: h.actorEmail,
      changes: h.changes,
      metadata: h.metadata,
      createdAt: h.createdAt,
    })),
  };
}
