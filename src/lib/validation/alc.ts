import { z } from "zod";
import { LINK_STATUSES, PLATFORMS } from "@/lib/social-links";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

export const alcCodeSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9-]{3,20}$/, "ALC code must be 3-20 letters, digits or hyphens");

export const createAlcSchema = z.object({
  alcCode: alcCodeSchema,
  alcName: z.string().trim().min(2, "ALC name is required").max(200),
  district: optionalText(80),
  memberName: optionalText(120),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Enter a valid email address")
    .max(200)
    .nullish()
    .or(z.literal("").transform(() => null))
    .transform((v) => v ?? null),
  facebookUrl: optionalText(500),
  instagramUrl: optionalText(500),
  youtubeUrl: optionalText(500),
  /** Digits only (spaces and other characters are removed); empty clears it. */
  facebookPageId: z
    .string()
    .trim()
    .max(40)
    .nullish()
    .transform((v) => (v ? v.replace(/\D/g, "") || null : null))
    .refine((v) => v === null || /^\d{6,25}$/.test(v), "Facebook Page ID is a number of 6-25 digits"),
});

export const updateAlcSchema = createAlcSchema
  .omit({ alcCode: true })
  .partial()
  .extend({
    isActive: z.boolean().optional(),
    reviewNotes: optionalText(2000).optional(),
    confirmFacebook: z.boolean().optional(),
    confirmInstagram: z.boolean().optional(),
  })
  .strict();

const boolParam = z
  .enum(["true", "false", "1", "0"])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === "true" || v === "1"));

export const listAlcQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  district: z.string().trim().max(80).optional(),
  platform: z.enum(PLATFORMS).optional(),
  linkStatus: z.enum(LINK_STATUSES).optional(),
  review: boolParam,
  shared: boolParam,
  active: z.enum(["true", "false", "all"]).default("true"),
  sort: z.enum(["alcCode", "alcName", "district", "createdAt", "updatedAt"]).default("alcCode"),
  order: z.enum(["asc", "desc"]).default("asc"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export type ListAlcQuery = z.infer<typeof listAlcQuerySchema>;
