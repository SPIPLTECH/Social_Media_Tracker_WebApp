import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
import { PLATFORMS } from "@/lib/social-links";

/**
 * A post detected automatically: through Meta's official API (Instagram Business Discovery) or a
 * public-data provider (Apify) for accounts the API cannot see. Reach is never available for other
 * people's accounts; public like/comment counts (and video plays where shown) are.
 */
const SocialPostSchema = new Schema(
  {
    platform: { type: String, enum: PLATFORMS, required: true },
    alcId: { type: Schema.Types.ObjectId, ref: "ALC", required: true },
    /** Meta media id. */
    externalId: { type: String, required: true },
    accountHandle: { type: String, required: true },
    permalink: { type: String, default: null },
    publishedAt: { type: Date, required: true },
    /** IST calendar day of publishedAt ("YYYY-MM-DD"). */
    publishedDate: { type: String, required: true },
    /** IMAGE | VIDEO | CAROUSEL_ALBUM */
    mediaType: { type: String, default: null },
    /** FEED | REELS | … */
    productType: { type: String, default: null },
    caption: { type: String, default: null, maxlength: 2200 },
    /** Has a campaign hashtag (see lib/campaign) - only these posts count as "Posted". */
    campaign: { type: Boolean, default: false },
    likeCount: { type: Number, default: null },
    commentsCount: { type: Number, default: null },
    /** Public video/reel plays where the source shows them (not available from Meta's API for other accounts). */
    viewCount: { type: Number, default: null },
    /** META_API = Meta Graph API; YOUTUBE_API = YouTube Data API; APIFY = public-data provider. */
    source: { type: String, enum: ["META_API", "APIFY", "YOUTUBE_API"], default: "META_API" },
    firstSeenAt: { type: Date, required: true },
    lastSeenAt: { type: Date, required: true },
  },
  { timestamps: true },
);

// One record per ALC and media item (two ALCs registered with the same account each get the post).
SocialPostSchema.index({ platform: 1, alcId: 1, externalId: 1 }, { unique: true });
SocialPostSchema.index({ publishedDate: 1, platform: 1, alcId: 1 });
SocialPostSchema.index({ alcId: 1, publishedAt: -1 });
SocialPostSchema.index({ alcId: 1, publishedDate: 1 });

export type SocialPostDoc = InferSchemaType<typeof SocialPostSchema> & { _id: mongoose.Types.ObjectId };
export const SocialPost: Model<SocialPostDoc> =
  (mongoose.models.SocialPost as Model<SocialPostDoc>) || mongoose.model<SocialPostDoc>("SocialPost", SocialPostSchema);
