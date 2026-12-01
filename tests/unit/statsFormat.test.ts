import { describe, expect, it } from "vitest";
import { bucketLabel, formatMs } from "@/lib/statsFormat";

describe("formatMs", () => {
  it("formats milliseconds, seconds and missing values", () => {
    expect(formatMs(null)).toBe("–");
    expect(formatMs(850)).toBe("850ms");
    expect(formatMs(1680)).toBe("1.7초");
    expect(formatMs(12_400)).toBe("12초");
  });
});

describe("bucketLabel", () => {
  // 2026-12-01T15:30Z is 2026-12-02 00:30 in Seoul (UTC+9).
  const iso = "2026-12-01T15:30:00.000Z";

  it("labels day buckets by the Korean calendar date", () => {
    expect(bucketLabel(iso, "7d")).toBe("12/2");
    expect(bucketLabel(iso, "30d", true)).toBe("12/2");
  });

  it("labels hour buckets in KST, 24-hour clock", () => {
    expect(bucketLabel(iso, "24h")).toBe("00시");
    expect(bucketLabel(iso, "24h", true)).toBe("12/2 00시");
    expect(bucketLabel("2026-12-01T05:00:00.000Z", "24h")).toBe("14시");
  });
});
