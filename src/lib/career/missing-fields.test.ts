import { describe, expect, it } from "vitest";

import type { DraftItem } from "./draft-schema";
import { analyzeMissingFields, buildFollowUpQuestions, computeDraftStatus } from "./missing-fields";

function draftItem(overrides: Partial<DraftItem> = {}): DraftItem {
  return {
    tempId: "item-1",
    kind: "WORK",
    data: { kind: "WORK", company: "腾讯", role: "产品经理", start: "2024-03", end: "2024-09", highlights: [] },
    fields: [],
    identityKey: "work|腾讯|产品经理",
    ...overrides,
  };
}

describe("draft missing fields", () => {
  it("marks required fields that the user has not supplied yet", () => {
    const item = draftItem({
      data: { kind: "WORK", company: "腾讯", role: "", start: "2024-03", end: "", highlights: [] },
    });
    expect(analyzeMissingFields([item])).toEqual(["item-1:/role", "item-1:/end"]);
  });

  it("asks for every missing field in one batch instead of one by one", () => {
    const item = draftItem({
      data: { kind: "WORK", company: "腾讯", role: "", start: "", end: "", highlights: [] },
    });
    const missing = analyzeMissingFields([item]);
    const questions = buildFollowUpQuestions([item], missing);
    expect(questions).toHaveLength(1);
    expect(questions[0]).toContain("职位");
    expect(questions[0]).toContain("开始时间");
    expect(questions[0]).toContain("结束时间");
  });

  it("keeps the draft in AWAITING_INFO until required fields are filled, then awaits confirmation", () => {
    const complete = draftItem();
    expect(computeDraftStatus([complete], ["/role"], false)).toBe("AWAITING_INFO");
    expect(computeDraftStatus([complete], [], false)).toBe("AWAITING_CONFIRM");
    expect(computeDraftStatus([complete], [], true)).toBe("PARTIALLY_CONFIRMED");
  });
});
