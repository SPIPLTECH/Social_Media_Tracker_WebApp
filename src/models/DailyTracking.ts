import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
import { PLATFORMS } from "@/lib/social-links";

export const TRACKING_STATUSES = ["GREEN", "RED", "YELLOW", "GREY"] as const;
export const TRACKING_PERIODS = ["DAILY", "WEEKLY", "CAMPAIGN"] as const;

const DailyTrackingSchema = new Schema(
  {
    alcId: { type: Schema.Types.ObjectId, ref: "ALC", required: true },
    /** Start of the tracking period (IST calendar day stored as a UTC instant). */
    trackingDate: { type: Date, required: true },
    platform: { type: String, enum: PLATFORMS, required: true },
    trackingPeriod: { type: String, enum: TRACKING_PERIODS, required: true },
    status: { type: String, enum: TRACKING_STATUSES, required: true },
    verifiedPostCount: { type: Number, default: 0 },
    pendingPostCount: { type: Number, default: 0 },
    lastCheckedAt: { type: Date, required: true },
  },
  { timestamps: true },
);

// Idempotency: exactly one record per ALC / platform / period / date.
DailyTrackingSchema.index({ alcId: 1, platform: 1, trackingPeriod: 1, trackingDate: 1 }, { unique: true });
DailyTrackingSchema.index({ trackingDate: 1, trackingPeriod: 1, status: 1 });

export type DailyTrackingDoc = InferSchemaType<typeof DailyTrackingSchema> & { _id: mongoose.Types.ObjectId };
export const DailyTracking: Model<DailyTrackingDoc> =
  (mongoose.models.DailyTracking as Model<DailyTrackingDoc>) || mongoose.model<DailyTrackingDoc>("DailyTracking", DailyTrackingSchema);
