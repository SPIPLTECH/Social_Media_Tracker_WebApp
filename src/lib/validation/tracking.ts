import { z } from "zod";
import { isValidDay, istDay } from "@/lib/dates";

export const trackingQuerySchema = z.object({
  date: z
    .string()
    .optional()
    .transform((v) => v || istDay())
    .refine(isValidDay, "date must be YYYY-MM-DD"),
  q: z.string().trim().max(100).optional(),
  district: z.string().trim().max(80).optional(),
  status: z.enum(["POSTED", "NOT_POSTED", "TO_CHECK", "NO_DATA"]).optional().or(z.literal("").transform(() => undefined)),
  sort: z.enum(["alcCode", "alcName", "status"]).default("alcCode"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});
