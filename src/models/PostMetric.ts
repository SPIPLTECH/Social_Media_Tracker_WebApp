import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

export const METRIC_SOURCES = ["MEMBER_REPORTED", "OCR_EXTRACTED", "ADMIN_ENTERED"] as const;
export const METRIC_STATUSES = ["UNVERIFIED", "VERIFIED", "REJECTED"] as const;

const OcrExtractionSchema = new Schema(
  {
    provider: String,
    detectedPlatform: String,
    views: Number,
    reach: Number,
    labels: [String],
    reportingDate: String,
    confidence: Number,
    unclear: Boolean,
  },
  { _id: false },
);

/**
 * One immutable snapshot of a post's metrics at a point in time.
 * New screenshots create new snapshots; snapshots are never overwritten.
 * Views and reach are stored separately and must never be summed together.
 */
const PostMetricSchema = new Schema(
  {
    submissionId: { type: Schema.Types.ObjectId, ref: "Submission", required: true },
    alcId: { type: Schema.Types.ObjectId, ref: "ALC", required: true },
    platform: { type: String, required: true },
    postType: { type: String, required: true },
    views: { type: Number, min: 0, default: null },
    reach: { type: Number, min: 0, default: null },
    // Engagement fields are only stored when the evidence shows them.
    likes: { type: Number, min: 0, default: null },
    comments: { type: Number, min: 0, default: null },
    shares: { type: Number, min: 0, default: null },
    saves: { type: Number, min: 0, default: null },
    metricSource: { type: String, enum: METRIC_SOURCES, required: true },
    reportedAt: { type: Date, required: true, default: Date.now },
    screenshotUrl: { type: String, default: null },
    screenshotPublicId: { type: String, default: null },
    ocrExtraction: { type: OcrExtractionSchema, default: null },
    verificationStatus: { type: String, enum: METRIC_STATUSES, default: "UNVERIFIED", required: true },
    verifiedAt: { type: Date, default: null },
    verifiedBy: { type: Schema.Types.ObjectId, ref: "Admin", default: null },
    /** When an admin corrects values, the previous values are recorded here. */
    corrections: {
      type: [{ field: String, from: Number, to: Number, by: { type: Schema.Types.ObjectId, ref: "Admin" }, at: Date, _id: false }],
      default: [],
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

PostMetricSchema.index({ submissionId: 1, reportedAt: -1 });
PostMetricSchema.index({ alcId: 1, verificationStatus: 1 });
PostMetricSchema.index({ verificationStatus: 1, platform: 1, reportedAt: -1 });

export type PostMetricDoc = InferSchemaType<typeof PostMetricSchema> & { _id: mongoose.Types.ObjectId };
export const PostMetric: Model<PostMetricDoc> =
  (mongoose.models.PostMetric as Model<PostMetricDoc>) || mongoose.model<PostMetricDoc>("PostMetric", PostMetricSchema);
