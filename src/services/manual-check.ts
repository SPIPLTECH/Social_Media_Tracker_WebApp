import { invalidateCache } from "@/lib/memo-cache";
import { Types } from "mongoose";
import { z } from "zod";
import { ApiError } from "@/lib/api";
import { addDays, isValidDay, istDay } from "@/lib/dates";
import { PLATFORM_LABEL, PLATFORMS, type Platform } from "@/lib/social-links";
import { ALC } from "@/models/ALC";
import { ManualCheck, MANUAL_CHECK_STATUSES } from "@/models/ManualCheck";
import { logAudit, type AuditActor } from "./audit";

/** How far back a DCU may record or change a check. */
export const MANUAL_CHECK_MAX_AGE_DAYS = 31;

const HOSTS: Record<Platform, RegExp> = {
  FACEBOOK: /(^|\.)(facebook\.com|fb\.com|fb\.watch)$/i,
  INSTAGRAM: /(^|\.)instagram\.com$/i,
  YOUTUBE: /(^|\.)(youtube\.com|youtu\.be)$/i,
};

const dayField = z.string().refine(isValidDay, "date must be YYYY-MM-DD");

export const manualCheckSchema = z
  .object({
    alcId: z.string().regex(/^[a-f0-9]{24}$/i, "Invalid ALC"),
    platform: z.enum(PLATFORMS),
    date: dayField,
    status: z.enum(MANUAL_CHECK_STATUSES),
    postUrl: z
      .string()
      .trim()
      .max(500)
      .nullish()
      .transform((v) => v || null),
    notes: z
      .string()
      .trim()
      .max(300)
      .nullish()
      .transform((v) => v || null),
  })
  .superRefine((v, ctx) => {
    if (!v.postUrl) return;
    let host = "";
    try {
      const u = new URL(/^https?:\/\//i.test(v.postUrl) ? v.postUrl : `https://${v.postUrl}`);
      host = u.hostname;
    } catch {
      ctx.addIssue({ code: "custom", path: ["postUrl"], message: "Enter a valid post link" });
      return;
    }
    if (!HOSTS[v.platform].test(host)) {
      ctx.addIssue({ code: "custom", path: ["postUrl"], message: `This is not a ${PLATFORM_LABEL[v.platform]} link` });
    }
    if (v.status !== "POSTED") ctx.addIssue({ code: "custom", path: ["postUrl"], message: "A post link can only be added when the status is Posted" });
  });

export const clearCheckSchema = z.object({
  alcId: z.string().regex(/^[a-f0-9]{24}$/i, "Invalid ALC"),
  platform: z.enum(PLATFORMS),
  date: dayField,
});

function assertDateAllowed(date: string) {
  const today = istDay();
  if (date > today) throw new ApiError(400, "You cannot record a check for a future date", "VALIDATION_ERROR");
  if (date < addDays(today, -MANUAL_CHECK_MAX_AGE_DAYS)) throw new ApiError(400, `Checks can only be recorded for the last ${MANUAL_CHECK_MAX_AGE_DAYS} days`, "VALIDATION_ERROR");
}

async function findScopedAlc(alcId: string, scope: Record<string, unknown>) {
  const alc = await ALC.findOne({ _id: alcId, ...scope, isActive: true }, { alcCode: 1 }).lean();
  if (!alc) throw new ApiError(404, "ALC not found", "NOT_FOUND");
  return alc;
}

export async function recordManualCheck(input: z.infer<typeof manualCheckSchema>, actor: AuditActor, scope: Record<string, unknown>, request: Request) {
  invalidateCache();
  assertDateAllowed(input.date);
  const alc = await findScopedAlc(input.alcId, scope);
  const postUrl = input.postUrl && !/^https?:\/\//i.test(input.postUrl) ? `https://${input.postUrl}` : input.postUrl;
  const key = { alcId: new Types.ObjectId(input.alcId), platform: input.platform, date: input.date };
  const before = await ManualCheck.findOne(key).lean();
  const doc = await ManualCheck.findOneAndUpdate(
    key,
    {
      $set: {
        status: input.status,
        postUrl,
        notes: input.notes,
        checkedBy: new Types.ObjectId(String(actor._id)),
        checkedByEmail: actor.email,
        checkedAt: new Date(),
      },
    },
    { upsert: true, returnDocument: "after", runValidators: true },
  ).lean();
  await logAudit({
    action: "TRACKING_MARKED",
    actor,
    entityType: "ALC",
    entityId: alc._id,
    changes: [{ field: `${input.platform.toLowerCase()} ${input.date}`, from: before?.status ?? null, to: input.status }],
    metadata: { alcCode: alc.alcCode, platform: input.platform, date: input.date, postUrl },
    request,
  });
  return doc!;
}

export async function clearManualCheck(input: z.infer<typeof clearCheckSchema>, actor: AuditActor, scope: Record<string, unknown>, request: Request) {
  invalidateCache();
  assertDateAllowed(input.date);
  const alc = await findScopedAlc(input.alcId, scope);
  const removed = await ManualCheck.findOneAndDelete({ alcId: new Types.ObjectId(input.alcId), platform: input.platform, date: input.date }).lean();
  if (removed) {
    await logAudit({
      action: "TRACKING_CLEARED",
      actor,
      entityType: "ALC",
      entityId: alc._id,
      changes: [{ field: `${input.platform.toLowerCase()} ${input.date}`, from: removed.status, to: null }],
      metadata: { alcCode: alc.alcCode, platform: input.platform, date: input.date },
      request,
    });
  }
  return { cleared: !!removed };
}
