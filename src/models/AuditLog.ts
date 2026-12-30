import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

export const AUDIT_ACTIONS = [
  "AUTH_LOGIN",
  "AUTH_LOGIN_FAILED",
  "AUTH_LOGOUT",
  "ADMIN_CREATED",
  "ALC_CREATED",
  "ALC_UPDATED",
  "ALC_DEACTIVATED",
  "ALC_REACTIVATED",
  "ALC_LINK_CONFIRMED",
  "ALC_IMPORT",
  "SUBMISSION_LINK_GENERATED",
  "SUBMISSION_CREATED",
  "SUBMISSION_VERIFIED",
  "SUBMISSION_REJECTED",
  "SUBMISSION_CORRECTION_REQUESTED",
  "TRACKING_MARKED",
  "TRACKING_CLEARED",
  "ALC_DATA_RESET",
  "FACEBOOK_PARTNER_LINKED",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

const AuditLogSchema = new Schema(
  {
    action: { type: String, enum: AUDIT_ACTIONS, required: true },
    actorId: { type: Schema.Types.ObjectId, ref: "Admin", default: null },
    actorEmail: { type: String, default: null },
    entityType: { type: String, enum: ["ALC", "Admin", "ImportBatch", "Submission", "Settings"], default: null },
    entityId: { type: Schema.Types.ObjectId, default: null },
    changes: {
      type: [{ field: String, from: Schema.Types.Mixed, to: Schema.Types.Mixed, _id: false }],
      default: [],
    },
    metadata: { type: Schema.Types.Mixed, default: {} },
    ip: { type: String, default: null },
    userAgent: { type: String, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

AuditLogSchema.index({ entityType: 1, entityId: 1, createdAt: -1 });
AuditLogSchema.index({ actorId: 1, createdAt: -1 });
AuditLogSchema.index({ action: 1, createdAt: -1 });

export type AuditLogDoc = InferSchemaType<typeof AuditLogSchema> & { _id: mongoose.Types.ObjectId };

export const AuditLog: Model<AuditLogDoc> =
  (mongoose.models.AuditLog as Model<AuditLogDoc>) || mongoose.model<AuditLogDoc>("AuditLog", AuditLogSchema);
