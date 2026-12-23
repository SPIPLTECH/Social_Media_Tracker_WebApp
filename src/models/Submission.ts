import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
import { PLATFORMS } from "@/lib/social-links";

export const POST_TYPES = ["IMAGE", "VIDEO", "REEL"] as const;
export const VERIFICATION_STATUSES = ["PENDING", "VERIFIED", "REJECTED", "NEEDS_REVIEW"] as const;

const EvidenceImageSchema = new Schema(
  {
    url: { type: String, required: true },
    publicId: { type: String, required: true },
    width: Number,
    height: Number,
    bytes: Number,
    format: String,
    uploadedAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

const SubmissionSchema = new Schema(
  {
    alcId: { type: Schema.Types.ObjectId, ref: "ALC", required: true },
    platform: { type: String, enum: PLATFORMS, required: true },
    postType: { type: String, enum: POST_TYPES, required: true },
    postUrl: { type: String, required: true, trim: true },
    /** Canonical form of postUrl used for duplicate prevention. */
    normalizedPostUrl: { type: String, required: true },
    publishedAt: { type: Date, required: true },
    /** IST calendar day the post was published ("YYYY-MM-DD"); drives daily tracking. */
    publishedDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    /** MEMBER = submitted by the ALC through its secure link; ADMIN = recorded by an admin/DCU who checked the post. */
    source: { type: String, enum: ["MEMBER", "ADMIN"], required: true, default: "MEMBER" },
    submittedBy: { type: Schema.Types.ObjectId, ref: "Admin", default: null },
    submittedAt: { type: Date, required: true, default: Date.now },
    submittedViews: { type: Number, min: 0, default: null },
    submittedReach: { type: Number, min: 0, default: null },
    evidenceImages: { type: [EvidenceImageSchema], default: [] },
    notes: { type: String, maxlength: 1000, default: null },
    verificationStatus: { type: String, enum: VERIFICATION_STATUSES, default: "PENDING", required: true },
    verifiedAt: { type: Date, default: null },
    verifiedBy: { type: Schema.Types.ObjectId, ref: "Admin", default: null },
    rejectionReason: { type: String, default: null },
    /** Latest note from the verifying admin (e.g. what to correct). Full history lives in Verification. */
    adminNotes: { type: String, maxlength: 1000, default: null },
  },
  { timestamps: true },
);

SubmissionSchema.index({ normalizedPostUrl: 1 }, { unique: true });
SubmissionSchema.index({ alcId: 1, platform: 1, publishedAt: -1 });
SubmissionSchema.index({ publishedDate: 1, alcId: 1, platform: 1 });
SubmissionSchema.index({ alcId: 1, submittedAt: -1 });
SubmissionSchema.index({ verificationStatus: 1, submittedAt: -1 });
SubmissionSchema.index({ platform: 1, postType: 1, publishedAt: -1 });

export type SubmissionDoc = InferSchemaType<typeof SubmissionSchema> & { _id: mongoose.Types.ObjectId };
export const Submission: Model<SubmissionDoc> =
  (mongoose.models.Submission as Model<SubmissionDoc>) || mongoose.model<SubmissionDoc>("Submission", SubmissionSchema);
