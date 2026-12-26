import { describe, expect, it } from "vitest";
import { cacheKey, invalidateCache, memo } from "@/lib/memo-cache";

describe("memo cache", () => {
  it("reuses a result within the TTL, shares concurrent calls and is cleared by changes", async () => {
    let runs = 0;
    const work = async () => ++runs;
    const key = cacheKey("t", { district: "Nagpur" });
    const [a, b] = await Promise.all([memo(key, 60_000, work), memo(key, 60_000, work)]);
    expect([a, b, runs]).toEqual([1, 1, 1]);
    expect(await memo(key, 60_000, work)).toBe(1);
    invalidateCache();
    expect(await memo(key, 60_000, work)).toBe(2);
    expect(await memo(key, 0, work)).toBe(3); // expired immediately
  });

  it("does not keep failures", async () => {
    let n = 0;
    const flaky = async () => {
      n++;
      if (n === 1) throw new Error("boom");
      return "ok";
    };
    await expect(memo("flaky", 60_000, flaky)).rejects.toThrow("boom");
    await new Promise((r) => setTimeout(r, 0));
    expect(await memo("flaky", 60_000, flaky)).toBe("ok");
  });
});
