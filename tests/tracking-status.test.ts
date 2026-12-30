import { describe, expect, it } from "vitest";
import { addDays, dayRange, istDay, istDayStart, isValidDay } from "@/lib/dates";
import { dayStatus, effectiveInstagramSync, facebookStatus, instagramStatus, rowStatus } from "@/services/tracking";

describe("IST date helpers", () => {
  it("uses the IST calendar day", () => {
    expect(istDay(new Date("2026-12-16T18:29:59Z"))).toBe("2026-12-16"); // 23:59:59 IST
    expect(istDay(new Date("2026-12-16T18:30:00Z"))).toBe("2026-12-17"); // 00:00 IST next day
  });
  it("computes day boundaries and ranges", () => {
    expect(istDayStart("2026-12-17").toISOString()).toBe("2026-12-16T18:30:00.000Z");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(dayRange("2026-12-30", "2027-01-02")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
    expect(isValidDay("2026-02-30")).toBe(false);
    expect(isValidDay("2026-12-16")).toBe(true);
  });
});

describe("dayStatus", () => {
  const today = "2026-12-16";
  const okSync = (iso: string) => ({ status: "OK", lastSuccessAt: new Date(iso) });

  it("is POSTED whenever a post exists, even for an account that later became untrackable", () => {
    expect(dayStatus(today, today, 1, okSync("2026-12-16T05:00:00Z"))).toBe("POSTED");
    expect(dayStatus("2026-12-10", today, 2, { status: "NOT_PROFESSIONAL" })).toBe("POSTED");
  });

  it("never reports personal / missing accounts as not posted", () => {
    expect(dayStatus(today, today, 0, { status: "NOT_PROFESSIONAL", lastSuccessAt: null })).toBe("NOT_TRACKABLE");
    expect(dayStatus("2026-12-10", today, 0, { status: "NO_HANDLE" })).toBe("NOT_TRACKABLE");
  });

  it("today: NO_POST_YET only after a successful check today", () => {
    expect(dayStatus(today, today, 0, okSync("2026-12-16T03:00:00Z"))).toBe("NO_POST_YET"); // 08:30 IST today
    expect(dayStatus(today, today, 0, okSync("2026-12-15T17:00:00Z"))).toBe("NOT_CHECKED"); // 22:30 IST yesterday
    expect(dayStatus(today, today, 0, { status: "PENDING", lastSuccessAt: null })).toBe("NOT_CHECKED");
  });

  it("past day: NOT_POSTED only when a successful check ran after the day ended", () => {
    expect(dayStatus("2026-12-15", today, 0, okSync("2026-12-15T18:30:00Z"))).toBe("NOT_POSTED"); // 00:00 IST on the 16th
    expect(dayStatus("2026-12-15", today, 0, okSync("2026-12-15T18:29:00Z"))).toBe("NOT_CHECKED"); // 23:59 IST on the 15th
  });

  it("uses the last successful check even when the latest check errored", () => {
    expect(dayStatus("2026-12-14", today, 0, { status: "ERROR", lastSuccessAt: new Date("2026-12-16T01:00:00Z") })).toBe("NOT_POSTED");
  });

  it("future days are FUTURE", () => {
    expect(dayStatus("2026-12-17", today, 0, okSync("2026-12-16T05:00:00Z"))).toBe("FUTURE");
  });
});

describe("platform merge rules", () => {
  const today = "2026-12-16";
  const sync = { status: "OK", lastSuccessAt: new Date("2026-12-16T05:00:00Z") };
  const manual = (status: "POSTED" | "NOT_POSTED" | "UNAVAILABLE") => ({ status, postUrl: null, checkedByEmail: "dcu@x.org", checkedAt: new Date() });

  it("instagram: API post wins over a DCU 'not posted'", () => {
    expect(instagramStatus(today, today, 1, sync, manual("NOT_POSTED"))).toEqual({ status: "POSTED", source: "API" });
  });
  it("instagram: DCU check fills in for untrackable accounts", () => {
    expect(instagramStatus(today, today, 0, { status: "NOT_PROFESSIONAL" }, manual("POSTED"))).toEqual({ status: "POSTED", source: "MANUAL" });
    expect(instagramStatus(today, today, 0, { status: "NOT_PROFESSIONAL" }, null)).toEqual({ status: "NOT_TRACKABLE", source: null });
  });
  it("facebook: DCU checks fill in when nothing was detected automatically", () => {
    expect(facebookStatus(today, today, 0, null, null)).toEqual({ status: "NOT_CHECKED", source: null });
    expect(facebookStatus(today, today, 0, null, manual("POSTED"))).toEqual({ status: "POSTED", source: "MANUAL" });
    expect(facebookStatus(today, today, 0, null, null, { status: "MISSING", adminConfirmed: true })).toEqual({ status: "NO_ACCOUNT", source: null });
    expect(facebookStatus("2026-12-17", today, 0, null, null)).toEqual({ status: "FUTURE", source: null });
  });
  it("facebook: automatic public check detects posts and negatives; hidden profiles are not 'not posted'", () => {
    expect(facebookStatus(today, today, 1, sync, manual("NOT_POSTED"))).toEqual({ status: "POSTED", source: "API" });
    expect(facebookStatus(today, today, 0, sync, null)).toEqual({ status: "NO_POST_YET", source: "API" });
    expect(facebookStatus(today, today, 0, { status: "NO_DATA", lastSuccessAt: null }, null)).toEqual({ status: "NOT_TRACKABLE", source: null });
  });
  it("instagram: public check is used only when Meta's API cannot see the account", () => {
    const pub = { status: "OK", lastSuccessAt: new Date("2026-12-16T10:00:00Z") };
    expect(effectiveInstagramSync({ status: "OK", lastSuccessAt: new Date("2026-12-16T12:00:00Z") }, pub)?.lastSuccessAt).toEqual(new Date("2026-12-16T12:00:00Z"));
    expect(effectiveInstagramSync({ status: "NOT_PROFESSIONAL" }, pub)).toEqual({ status: "OK", lastSuccessAt: pub.lastSuccessAt });
    expect(effectiveInstagramSync({ status: "NOT_PROFESSIONAL" }, { status: "PENDING" })).toEqual({ status: "NOT_PROFESSIONAL" });
    // Meta blocked/stale: a newer public check wins.
    expect(effectiveInstagramSync({ status: "OK", lastSuccessAt: new Date("2026-12-15T05:00:00Z") }, pub)).toEqual({ status: "OK", lastSuccessAt: pub.lastSuccessAt });
  });
  it("row status: any post = posted; anything unchecked = to check; unavailable never counts as not posted", () => {
    expect(rowStatus("NO_POST_YET", "POSTED")).toBe("POSTED");
    expect(rowStatus("NO_POST_YET", "NOT_CHECKED")).toBe("TO_CHECK");
    expect(rowStatus("NOT_POSTED", "NOT_POSTED")).toBe("NOT_POSTED");
    expect(rowStatus("UNAVAILABLE", "NO_ACCOUNT")).toBe("NO_DATA");
    expect(rowStatus("NOT_POSTED", "UNAVAILABLE")).toBe("NOT_POSTED");
  });
});

describe("Facebook Pages we cannot read yet", () => {
  const today = istDay();
  it("shows 'not connected' (not 'not checked') while waiting for access, and asks for a check", () => {
    const waiting = { status: "ERROR", lastSuccessAt: null, error: "Waiting for Meta approval (Page Public Content Access)" };
    expect(dayStatus(today, today, 0, waiting)).toBe("NOT_CONNECTED");
    expect(dayStatus(today, today, 1, waiting)).toBe("POSTED");
    expect(dayStatus(today, today, 0, { status: "ERROR", error: "Not a Facebook Page link (share/post link) - add the Page link" })).toBe("NOT_CONNECTED");
    // A temporary API failure is still "not checked".
    expect(dayStatus(today, today, 0, { status: "ERROR", error: "Meta API error" })).toBe("NOT_CHECKED");
    expect(rowStatus("NO_POST_YET", "NOT_CONNECTED")).toBe("TO_CHECK");
  });
});

describe("Facebook only for linked Pages", () => {
  it("shows NOT_CONNECTED unless the Page is linked, a post was found or a DCU ticked it", async () => {
    const { facebookOnlyIfConnected } = await import("@/services/tracking");
    expect(facebookOnlyIfConnected({ status: "NO_POST_YET", source: "API" }, false)).toEqual({ status: "NOT_CONNECTED", source: null });
    expect(facebookOnlyIfConnected({ status: "NOT_CHECKED", source: null }, false)).toEqual({ status: "NOT_CONNECTED", source: null });
    expect(facebookOnlyIfConnected({ status: "NO_POST_YET", source: "API" }, true)).toEqual({ status: "NO_POST_YET", source: "API" });
    expect(facebookOnlyIfConnected({ status: "POSTED", source: "API" }, false)).toEqual({ status: "POSTED", source: "API" });
    expect(facebookOnlyIfConnected({ status: "NOT_POSTED", source: "MANUAL" }, false)).toEqual({ status: "NOT_POSTED", source: "MANUAL" });
    expect(facebookOnlyIfConnected({ status: "NO_ACCOUNT", source: null }, false)).toEqual({ status: "NO_ACCOUNT", source: null });
  });
});
