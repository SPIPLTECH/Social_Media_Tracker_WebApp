import type { Types } from "mongoose";
import { AuditLog, type AuditAction } from "@/models/AuditLog";

export interface AuditActor {
  _id: Types.ObjectId | string;
  email: string;
}

export interface AuditInput {
  action: AuditAction;
  actor?: AuditActor | null;
  actorEmail?: string | null;
  entityType?: "ALC" | "Admin" | "ImportBatch" | "Submission" | "Settings";
  entityId?: Types.ObjectId | string | null;
  changes?: { field: string; from: unknown; to: unknown }[];
  metadata?: Record<string, unknown>;
  request?: Request | null;
}

function clientIp(req: Request | null | undefined): string | null {
  if (!req) return null;
  const fwd = req.headers.get("x-forwarded-for");
  return fwd?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || null;
}

/** Record an administrative action. Failures are logged but never break the calling operation. */
export async function logAudit(input: AuditInput): Promise<void> {
  try {
    await AuditLog.create({
      action: input.action,
      actorId: input.actor?._id ?? null,
      actorEmail: input.actor?.email ?? input.actorEmail ?? null,
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
      changes: input.changes ?? [],
      metadata: input.metadata ?? {},
      ip: clientIp(input.request),
      userAgent: input.request?.headers.get("user-agent")?.slice(0, 300) ?? null,
    });
  } catch (err) {
    console.error("[audit] failed to write audit log", input.action, err);
  }
}

/** Compare two flat objects and return the changed fields. */
export function diffFields(before: Record<string, unknown>, after: Record<string, unknown>) {
  const changes: { field: string; from: unknown; to: unknown }[] = [];
  for (const key of Object.keys(after)) {
    const a = before[key] ?? null;
    const b = after[key] ?? null;
    if (JSON.stringify(a) !== JSON.stringify(b)) changes.push({ field: key, from: a, to: b });
  }
  return changes;
}
