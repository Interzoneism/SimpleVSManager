import { describe, expect, it } from "vitest";
import { compareVersions } from "./version";

describe("compareVersions", () => {
  it("compares numerically", () => {
    expect(compareVersions("1.10", "1.9.9")).toBeGreaterThan(0);
    expect(compareVersions("1.2", "1.2.0")).toBe(0);
    expect(compareVersions(null, "1.0")).toBeLessThan(0);
  });

  it("puts pre-releases before their release", () => {
    expect(compareVersions("1.0.0", "1.0.0-rc.1")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0-rc.1", "1.0.0")).toBeLessThan(0);
    expect(compareVersions("1.0.0-rc.2", "1.0.0-rc.1")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0-rc.1", "1.0.0-beta.5")).toBeGreaterThan(0);
    expect(compareVersions("1.0.1-rc.1", "1.0.0")).toBeGreaterThan(0);
    expect(compareVersions("1.20.0 (stable)", "1.20.0")).toBe(0);
  });
});
