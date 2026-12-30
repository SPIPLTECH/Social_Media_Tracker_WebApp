import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

/**
 * The campaign's central Facebook account (e.g. "Mkcl Vidarbha East"): centres give it Facebook access to
 * their Page, and its long-lived user token (stored encrypted) lists those Pages with their Page tokens.
 * Singleton document (key = "central").
 */
const FacebookCentralSchema = new Schema(
  {
    key: { type: String, required: true, unique: true, default: "central" },
    accountName: { type: String, default: null },
    tokenEnc: { type: String, default: null, select: false },
    tokenExpiresAt: { type: Date, default: null },
    /** SHA-256 of the FB_CENTRAL_USER_TOKEN it was made from, so a new token in the settings is picked up. */
    sourceHash: { type: String, default: null },
    lastSyncAt: { type: Date, default: null },
    lastError: { type: String, default: null },
  },
  { timestamps: true },
);

/** A Page the central account can read that is not linked to an ALC yet (shown under "Facebook Pages"). */
const FacebookPageInboxSchema = new Schema(
  {
    pageId: { type: String, required: true, unique: true },
    pageName: { type: String, default: null },
    username: { type: String, default: null },
    tokenEnc: { type: String, default: null, select: false },
    firstSeenAt: { type: Date, required: true },
    lastSeenAt: { type: Date, required: true },
    linkedAlcId: { type: Schema.Types.ObjectId, ref: "ALC", default: null },
    ignored: { type: Boolean, default: false },
  },
  { timestamps: true },
);

export type FacebookCentralDoc = InferSchemaType<typeof FacebookCentralSchema> & { _id: mongoose.Types.ObjectId };
export const FacebookCentral: Model<FacebookCentralDoc> =
  (mongoose.models.FacebookCentral as Model<FacebookCentralDoc>) || mongoose.model<FacebookCentralDoc>("FacebookCentral", FacebookCentralSchema);

export type FacebookPageInboxDoc = InferSchemaType<typeof FacebookPageInboxSchema> & { _id: mongoose.Types.ObjectId };
export const FacebookPageInbox: Model<FacebookPageInboxDoc> =
  (mongoose.models.FacebookPageInbox as Model<FacebookPageInboxDoc>) || mongoose.model<FacebookPageInboxDoc>("FacebookPageInbox", FacebookPageInboxSchema);
