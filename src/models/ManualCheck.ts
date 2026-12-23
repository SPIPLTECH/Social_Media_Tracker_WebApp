import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
import { PLATFORMS } from "@/lib/social-links";

export const MANUAL_CHECK_STATUSES = ["POSTED", "NOT_POSTED", "UNAVAILABLE"] as const;
export type ManualCheckStatus = (typeof MANUAL_CHECK_STATUSES)[number];

/**
 * A DCU/admin's manual check of one ALC profile on one IST day: they opened the profile and
 * recorded whether a post was published. Used for Facebook (no API access) and for Instagram
 * accounts the API cannot see (personal accounts). UNAVAILABLE = profile private / not opening,
 * which is never treated as "not posted".
 */
const ManualCheckSchema = new Schema(
  {
    alcId: { type: Schema.Types.ObjectId, ref: "ALC", required: true },
    platform: { type: String, enum: PLATFORMS, required: true },
    /** IST calendar day ("YYYY-MM-DD"). */
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    status: { type: String, enum: MANUAL_CHECK_STATUSES, required: true },
    postUrl: { type: String, default: null, maxlength: 500 },
    notes: { type: String, default: null, maxlength: 300 },
    checkedBy: { type: Schema.Types.ObjectId, ref: "Admin", required: true },
    checkedByEmail: { type: String, required: true },
    checkedAt: { type: Date, required: true },
  },
  { timestamps: true },
);

// One current answer per ALC / platform / day; changes are kept in the audit log.
ManualCheckSchema.index({ alcId: 1, platform: 1, date: 1 }, { unique: true });
ManualCheckSchema.index({ date: 1, platform: 1 });

export type ManualCheckDoc = InferSchemaType<typeof ManualCheckSchema> & { _id: mongoose.Types.ObjectId };
export const ManualCheck: Model<ManualCheckDoc> =
  (mongoose.models.ManualCheck as Model<ManualCheckDoc>) || mongoose.model<ManualCheckDoc>("ManualCheck", ManualCheckSchema);
