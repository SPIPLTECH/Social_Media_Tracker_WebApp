import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
import { LINK_ISSUES, LINK_STATUSES } from "@/lib/social-links";

const SocialProfileSchema = new Schema(
  {
    /** Normalised profile URL (null when the supplied value could not be interpreted). */
    url: { type: String, default: null, trim: true },
    /** The value as last entered (by import or by an admin). Original import values live in `originalImport`. */
    raw: { type: String, default: null },
    handle: { type: String, default: null },
    dedupeKey: { type: String, default: null },
    status: { type: String, enum: LINK_STATUSES, default: "MISSING", required: true },
    issues: { type: [String], enum: Object.keys(LINK_ISSUES), default: [] },
    alternateUrls: { type: [String], default: [] },
    /** Canonical profile address used for automatic checks when the given link is a share/redirect link. */
    resolvedUrl: { type: String, default: null },
    /** Which Facebook scraper reads this profile: CHEAP (pay per post) or OFFICIAL (handles share links). Learned automatically. */
    scraper: { type: String, enum: ["CHEAP", "OFFICIAL", null], default: null },
    /** Where the current value came from. Re-imports never overwrite values an admin has edited. */
    source: { type: String, enum: ["IMPORT", "ADMIN"], default: "IMPORT" },
    /** Admin has manually confirmed this link (e.g. opened a share link) or confirmed there is no profile. */
    adminConfirmed: { type: Boolean, default: false },
    confirmedBy: { type: Schema.Types.ObjectId, ref: "Admin", default: null },
    confirmedAt: { type: Date, default: null },
  },
  { _id: false },
);

const OriginalImportSchema = new Schema(
  {
    batchId: { type: Schema.Types.ObjectId, ref: "ImportBatch", required: true },
    fileName: { type: String, required: true },
    rowNumber: { type: Number, required: true },
    importedAt: { type: Date, required: true },
    /** Every column of the source row, exactly as read (stringified). Never modified after import. */
    values: { type: Schema.Types.Mixed, required: true },
  },
  { _id: false },
);

export const IG_SYNC_STATUSES = ["PENDING", "OK", "NOT_PROFESSIONAL", "NO_HANDLE", "ERROR"] as const;

/** Result of the latest automatic Instagram check (Meta Business Discovery). */
const InstagramSyncSchema = new Schema(
  {
    status: { type: String, enum: IG_SYNC_STATUSES, default: "PENDING" },
    lastCheckedAt: { type: Date, default: null },
    lastSuccessAt: { type: Date, default: null },
    error: { type: String, default: null },
    accountName: { type: String, default: null },
    followersCount: { type: Number, default: null },
    mediaCount: { type: Number, default: null },
  },
  { _id: false },
);

/**
 * Result of the latest public-data check through a third-party provider (Apify).
 * OK = posts were visible; NO_DATA = profile returned nothing (private, removed or blocked).
 */
const PublicSyncSchema = new Schema(
  {
    status: { type: String, enum: ["PENDING", "OK", "NO_DATA", "ERROR"], default: "PENDING" },
    lastCheckedAt: { type: Date, default: null },
    lastSuccessAt: { type: Date, default: null },
    /** Last FULL check (visibility refresh); RECENT checks only cover profiles known to be visible. */
    lastFullCheckAt: { type: Date, default: null },
    error: { type: String, default: null },
  },
  { _id: false },
);

/** Result of the latest YouTube Data API check of the ALC's channel. */
const YoutubeSyncSchema = new Schema(
  {
    status: { type: String, enum: ["PENDING", "OK", "NO_DATA", "ERROR"], default: "PENDING" },
    lastCheckedAt: { type: Date, default: null },
    lastSuccessAt: { type: Date, default: null },
    error: { type: String, default: null },
    /** Resolved channel id (UC...) and its uploads playlist, so each check costs one API unit. */
    channelId: { type: String, default: null },
    channelTitle: { type: String, default: null },
    subscriberCount: { type: Number, default: null },
  },
  { _id: false },
);

/**
 * Facebook Page connected by the centre itself through "Connect Facebook Page" (Facebook Login).
 * The Page access token is stored encrypted and never selected by default.
 */
const FacebookConnectionSchema = new Schema(
  {
    pageId: { type: String, default: null },
    pageName: { type: String, default: null },
    tokenEnc: { type: String, default: null, select: false },
    status: { type: String, enum: ["CONNECTED", "EXPIRED", null], default: null },
    connectedAt: { type: Date, default: null },
    error: { type: String, default: null },
  },
  { _id: false },
);

/** Facebook Page the centre shared with the campaign's business portfolio as a partner (no Facebook Login needed). */
const FacebookPartnerSchema = new Schema(
  {
    pageId: { type: String, default: null },
    pageName: { type: String, default: null },
    linkedAt: { type: Date, default: null },
    /** Page id we asked access to (Business portfolio → client_pages request); linked once the centre approves. */
    requestedPageId: { type: String, default: null },
    requestedAt: { type: Date, default: null },
  },
  { _id: false },
);

const ALCSchema = new Schema(
  {
    originalExcelId: { type: String, default: null, trim: true },
    alcCode: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      match: [/^[A-Za-z0-9-]{3,20}$/, "ALC code must be 3-20 letters, digits or hyphens"],
    },
    alcName: { type: String, required: true, trim: true, maxlength: 200 },
    district: { type: String, default: null, trim: true, maxlength: 80 },
    memberName: { type: String, default: null, trim: true, maxlength: 120 },
    email: { type: String, default: null, trim: true, lowercase: true, maxlength: 200 },
    facebook: { type: SocialProfileSchema, default: () => ({}) },
    /** Numeric Facebook Page ID (Page → About → Page transparency), used to request partner access. */
    facebookPageId: { type: String, default: null, trim: true, maxlength: 30 },
    instagram: { type: SocialProfileSchema, default: () => ({}) },
    youtube: { type: SocialProfileSchema, default: () => ({}) },
    instagramSync: { type: InstagramSyncSchema, default: () => ({}) },
    /** Instagram via public-data provider, used only when Meta's API cannot see the account. */
    instagramPublicSync: { type: PublicSyncSchema, default: () => ({}) },
    /** Facebook via public-data provider (Meta's API gives no access to other people's Facebook). */
    facebookSync: { type: PublicSyncSchema, default: () => ({}) },
    facebookConnection: { type: FacebookConnectionSchema, default: () => ({}) },
    facebookPartner: { type: FacebookPartnerSchema, default: () => ({}) },
    youtubeSync: { type: YoutubeSyncSchema, default: () => ({}) },
    /** SHA-256 hash of the member submission token (Phase 3). The token itself is never stored. */
    submissionTokenHash: { type: String, default: null, select: false },
    submissionTokenCreatedAt: { type: Date, default: null },
    isActive: { type: Boolean, default: true },
    reviewNotes: { type: String, default: null, maxlength: 2000 },
    originalImport: { type: OriginalImportSchema, default: null },
    lastImportBatchId: { type: Schema.Types.ObjectId, ref: "ImportBatch", default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: "Admin", default: null },
    updatedBy: { type: Schema.Types.ObjectId, ref: "Admin", default: null },
  },
  { timestamps: true },
);

ALCSchema.index({ district: 1, isActive: 1 });
ALCSchema.index({ "facebook.status": 1 });
ALCSchema.index({ "instagram.status": 1 });
ALCSchema.index({ "facebook.dedupeKey": 1 }, { partialFilterExpression: { "facebook.dedupeKey": { $type: "string" } } });
ALCSchema.index({ "instagram.dedupeKey": 1 }, { partialFilterExpression: { "instagram.dedupeKey": { $type: "string" } } });
ALCSchema.index({ submissionTokenHash: 1 }, { unique: true, partialFilterExpression: { submissionTokenHash: { $type: "string" } } });
ALCSchema.index({ alcName: 1 });
ALCSchema.index({ isActive: 1, "instagramSync.lastCheckedAt": 1 });

export type ALCDoc = InferSchemaType<typeof ALCSchema> & { _id: mongoose.Types.ObjectId };
export type SocialProfile = InferSchemaType<typeof SocialProfileSchema>;

export const ALC: Model<ALCDoc> = (mongoose.models.ALC as Model<ALCDoc>) || mongoose.model<ALCDoc>("ALC", ALCSchema);
