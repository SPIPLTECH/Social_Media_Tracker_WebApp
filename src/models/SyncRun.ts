import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

/** Execution log of each automatic / manual Instagram sync. */
const SyncRunSchema = new Schema(
  {
    platform: { type: String, default: "INSTAGRAM" },
    trigger: { type: String, enum: ["CRON", "MANUAL"], required: true },
    triggeredBy: { type: String, default: null },
    status: { type: String, enum: ["RUNNING", "COMPLETED", "STOPPED", "FAILED", "NOT_CONFIGURED"], required: true },
    /** Why a run stopped early: time budget, rate limit, token problem. */
    stopReason: { type: String, default: null },
    startedAt: { type: Date, required: true },
    finishedAt: { type: Date, default: null },
    accountsChecked: { type: Number, default: 0 },
    accountsOk: { type: Number, default: 0 },
    accountsNotTrackable: { type: Number, default: 0 },
    accountsFailed: { type: Number, default: 0 },
    newPosts: { type: Number, default: 0 },
    remaining: { type: Number, default: 0 },
    error: { type: String, default: null },
    /** Sample of per-account failures (first 20). */
    failures: { type: [{ handle: String, message: String, _id: false }], default: [] },
    appUsage: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: false },
);

SyncRunSchema.index({ startedAt: -1 });

export type SyncRunDoc = InferSchemaType<typeof SyncRunSchema> & { _id: mongoose.Types.ObjectId };
export const SyncRun: Model<SyncRunDoc> = (mongoose.models.SyncRun as Model<SyncRunDoc>) || mongoose.model<SyncRunDoc>("SyncRun", SyncRunSchema);
