import { NextResponse } from "next/server";
import { ZodError } from "zod";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = "ERROR",
    public details?: unknown,
  ) {
    super(message);
  }
}

export type ApiSuccess<T> = { success: true; data: T };
export type ApiFailure = { success: false; error: { code: string; message: string; details?: unknown } };

export function ok<T>(data: T, init?: ResponseInit) {
  return NextResponse.json<ApiSuccess<T>>({ success: true, data }, init);
}

export function fail(status: number, code: string, message: string, details?: unknown) {
  return NextResponse.json<ApiFailure>({ success: false, error: { code, message, ...(details ? { details } : {}) } }, { status });
}

type Handler<C> = (req: Request, ctx: C) => Promise<Response>;

/** Wrap a route handler with consistent error responses. */
export function handle<C = unknown>(fn: Handler<C>): Handler<C> {
  return async (req, ctx) => {
    try {
      return await fn(req, ctx);
    } catch (err) {
      if (err instanceof ApiError) return fail(err.status, err.code, err.message, err.details);
      if (err instanceof ZodError) {
        return fail(400, "VALIDATION_ERROR", err.issues[0]?.message ?? "Invalid request", err.issues.map((i) => ({ path: i.path.join("."), message: i.message })));
      }
      if (typeof err === "object" && err && (err as { code?: number }).code === 11000) {
        const key = Object.keys((err as { keyValue?: object }).keyValue ?? {})[0];
        return fail(409, "DUPLICATE", key ? `A record with this ${key} already exists` : "Duplicate record");
      }
      if (typeof err === "object" && err && (err as { name?: string }).name === "ValidationError") {
        return fail(400, "VALIDATION_ERROR", (err as Error).message);
      }
      console.error("[api] unhandled error", req.method, new URL(req.url).pathname, err);
      return fail(500, "INTERNAL_ERROR", "Something went wrong. Please try again.");
    }
  };
}

/**
 * Reject cross-site state-changing requests. SameSite=Lax cookies already block most CSRF;
 * this checks Origin as a second layer.
 */
export function assertSameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) return; // non-browser clients (curl, server-to-server) send no Origin
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    if (new URL(origin).host !== host) throw new ApiError(403, "Cross-origin request rejected", "FORBIDDEN");
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(403, "Invalid Origin header", "FORBIDDEN");
  }
}

export function isValidObjectId(id: string) {
  return /^[a-f0-9]{24}$/i.test(id);
}
