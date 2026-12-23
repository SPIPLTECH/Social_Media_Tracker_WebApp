import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
import { PLATFORMS } from "@/lib/social-links";
import { TRACKING_PERIODS } from "./DailyTracking";

/** Singleton campaign configuration document (key = "campaign"). */
const SettingsSchema = new Schema(
  {
    key: { type: String, required: true, unique: true, default: "campaign" },
    campaignName: { type: String, default: "Vidarbha AI Awareness Campaign" },
    trackingFrequency: { type: String, enum: TRACKING_PERIODS, default: "DAILY" },
    trackingStartDate: { type: Date, default: null },
    trackingEndDate: { type: Date, default: null },
    /** Submission deadline as HH:mm in `timezone`, applied to each tracking period. */
    submissionDeadline: { type: String, default: "23:59", match: /^([01]\d|2[0-3]):[0-5]\d$/ },
    timezone: { type: String, default: "Asia/Kolkata" },
    requiredPlatforms: { type: [String], enum: PLATFORMS, default: ["FACEBOOK", "INSTAGRAM"] },
    minimumPosts: { type: Number, min: 1, default: 1 },
    /** Empty = all active ALCs. */
    applicableAlcIds: { type: [Schema.Types.ObjectId], ref: "ALC", default: [] },
    campaignPostingDates: { type: [Date], default: [] },
    updatedBy: { type: Schema.Types.ObjectId, ref: "Admin", default: null },
  },
  { timestamps: true },
);

export type SettingsDoc = InferSchemaType<typeof SettingsSchema> & { _id: mongoose.Types.ObjectId };
export const Settings: Model<SettingsDoc> =
  (mongoose.models.Settings as Model<SettingsDoc>) || mongoose.model<SettingsDoc>("Settings", SettingsSchema);
