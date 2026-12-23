import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

export const ADMIN_ROLES = ["SUPER_ADMIN", "DISTRICT_ADMIN"] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

const AdminSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, required: true, unique: true, trim: true, lowercase: true, maxlength: 200 },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ADMIN_ROLES, required: true, default: "DISTRICT_ADMIN" },
    assignedDistricts: { type: [String], default: [] },
    /** District admins may verify submissions only when this is granted (Phase 4). */
    canVerify: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
    /** Incremented to invalidate all existing sessions (password change, deactivation). */
    sessionVersion: { type: Number, default: 0 },
    failedLoginCount: { type: Number, default: 0 },
    lockedUntil: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
  },
  { timestamps: true },
);

export type AdminDoc = InferSchemaType<typeof AdminSchema> & { _id: mongoose.Types.ObjectId };

export const Admin: Model<AdminDoc> = (mongoose.models.Admin as Model<AdminDoc>) || mongoose.model<AdminDoc>("Admin", AdminSchema);
