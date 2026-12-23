import mongoose, { Schema, type Model } from "mongoose";

/** Fixed-window request counters for public endpoints. Documents expire automatically. */
const RateLimitSchema = new Schema({
  key: { type: String, required: true },
  windowStart: { type: Date, required: true },
  count: { type: Number, default: 0 },
  expiresAt: { type: Date, required: true },
});

RateLimitSchema.index({ key: 1, windowStart: 1 }, { unique: true });
RateLimitSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

interface RateLimitDoc {
  key: string;
  windowStart: Date;
  count: number;
  expiresAt: Date;
}

export const RateLimit: Model<RateLimitDoc> = (mongoose.models.RateLimit as Model<RateLimitDoc>) || mongoose.model<RateLimitDoc>("RateLimit", RateLimitSchema);
