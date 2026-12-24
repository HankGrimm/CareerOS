import { describe, expect, it } from "vitest";

import { careerFactIdentity, detectCareerConflicts, type ExistingFactIdentity } from "./fact-identity";
import { parseFactData } from "./fact-schema";

describe("career fact identity and conflicts", () => {
  it("normalizes company suffixes, whitespace and casing for a stable identity key", () => {
    const a = parseFactData({ kind: "WORK", company: "ByteDance Ltd.", role: "Product Manager", start: "2024-03", end: "2024-09" });
    const b = parseFactData({ kind: "WORK", company: "  bytedance  ", role: "product manager", start: "2024-03", end: "2024-09" });
    expect(careerFactIdentity("WORK", a)).toBe(careerFactIdentity("WORK", b));
  });

  it("detects exact duplicates and field mismatches", () => {
    const existingData = parseFactData({ kind: "WORK", company: "腾讯", role: "产品经理", start: "2024-03", end: "2024-09" });
    const existing: ExistingFactIdentity[] = [{
      id: "fact-1", kind: "WORK", identityKey: careerFactIdentity("WORK", existingData),
      data: existingData, title: "腾讯 · 产品经理",
    }];
    const same = parseFactData({ kind: "WORK", company: "腾讯", role: "产品经理", start: "2024-03", end: "2024-09" });
    expect(detectCareerConflicts("WORK", same, existing).map((c) => c.type)).toEqual(["duplicate"]);

    // Identity fields (company/role/start/end) differ => a separate experience;
    // non-identity fields with the same identity => field-mismatch.
    const different = parseFactData({ kind: "WORK", company: "腾讯", role: "产品经理", start: "2024-03", end: "2024-09", team: "增长组" });
    const conflicts = detectCareerConflicts("WORK", different, existing);
    expect(conflicts.some((c) => c.type === "field-mismatch" && c.path === "/team")).toBe(true);
  });

  it("reports timeline overlap as advisory without blocking", () => {
    const existingData = parseFactData({ kind: "INTERNSHIP", company: "字节", role: "产品实习", start: "2024-01", end: "2024-06" });
    const existing: ExistingFactIdentity[] = [{
      id: "fact-2", kind: "INTERNSHIP", identityKey: careerFactIdentity("INTERNSHIP", existingData),
      data: existingData, title: "字节 · 产品实习",
    }];
    const candidate = parseFactData({ kind: "INTERNSHIP", company: "阿里", role: "运营实习", start: "2024-04", end: "2024-07" });
    const conflicts = detectCareerConflicts("INTERNSHIP", candidate, existing);
    expect(conflicts.map((c) => c.type)).toEqual(["timeline-overlap"]);
  });
});
