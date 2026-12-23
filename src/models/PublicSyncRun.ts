import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
import { PLATFORMS } from "@/lib/social-links";

/** One Apify scrape (started on one call, collected on a later one). Doubles as the execution log. */
const PublicSyncRunSchema = new Schema(
  {
    platform: { type: String, enum: PLATFORMS, required: true },
    provider: { type: String, default: "APIFY" },
    /** FULL = latest posts per profile (also tells visible vs hidden); RECENT = only posts since yesterday (cheap). */
    mode: { type: String, enum: ["FULL", "RECENT"], default: "FULL" },
    actor: { type: String, required: true },
    apifyRunId: { type: String, required: true },
    datasetId: { type: String, required: true },
    status: { type: String, enum: ["RUNNING", "COLLECTED", "FAILED"], required: true },
    trigger: { type: String, enum: ["CRON", "MANUAL"], required: true },
    /** Which ALCs each requested profile belongs to: key = lower-case handle (IG) or URL (FB). */
    targets: { type: [{ key: String, input: String, alcIds: [Schema.Types.ObjectId], _id: false }], default: [] },
    startedAt: { type: Date, required: true },
    finishedAt: { type: Date, default: null },
    itemsReceived: { type: Number, default: 0 },
    newPosts: { type: Number, default: 0 },
    profilesWithPosts: { type: Number, default: 0 },
    profilesWithoutData: { type: Number, default: 0 },
    costUsd: { type: Number, default: null },
    error: { type: String, default: null },
  },
  { timestamps: false },
);

PublicSyncRunSchema.index({ status: 1, startedAt: -1 });
PublicSyncRunSchema.index({ platform: 1, startedAt: -1 });

export type PublicSyncRunDoc = InferSchemaType<typeof PublicSyncRunSchema> & { _id: mongoose.Types.ObjectId };
export const PublicSyncRun: Model<PublicSyncRunDoc> =
  (mongoose.models.PublicSyncRun as Model<PublicSyncRunDoc>) || mongoose.model<PublicSyncRunDoc>("PublicSyncRun", PublicSyncRunSchema);
