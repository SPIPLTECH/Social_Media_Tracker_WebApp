import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
import { VERIFICATION_STATUSES } from "./Submission";

/** Append-only history of every verification decision on a submission. */
const VerificationSchema = new Schema(
  {
    submissionId: { type: Schema.Types.ObjectId, ref: "Submission", required: true },
    adminId: { type: Schema.Types.ObjectId, ref: "Admin", required: true },
    action: { type: String, enum: ["APPROVE", "REJECT", "REQUEST_CORRECTION", "EDIT_METRICS", "NOTE"], required: true },
    previousStatus: { type: String, enum: VERIFICATION_STATUSES, required: true },
    newStatus: { type: String, enum: VERIFICATION_STATUSES, required: true },
    notes: { type: String, maxlength: 2000, default: null },
    rejectionReason: { type: String, maxlength: 1000, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

VerificationSchema.index({ submissionId: 1, createdAt: -1 });

export type VerificationDoc = InferSchemaType<typeof VerificationSchema> & { _id: mongoose.Types.ObjectId };
export const Verification: Model<VerificationDoc> =
  (mongoose.models.Verification as Model<VerificationDoc>) || mongoose.model<VerificationDoc>("Verification", VerificationSchema);
