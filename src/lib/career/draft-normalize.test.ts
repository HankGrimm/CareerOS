import { describe, expect, it } from "vitest";

import { DraftValidationError, USER_ADDED_QUOTE, normalizeDraftForReview } from "./draft-normalize";
import type { DraftItem } from "./draft-schema";
import { careerFactIdentity, type ExistingFactIdentity } from "./fact-identity";
import { parseFactData } from "./fact-schema";

const existingData = parseFactData({ kind: "WORK", company: "腾讯", role: "产品经理", start: "2024-03", end: "2024-09" });
const existing: ExistingFactIdentity[] = [{
  id: "fact-1",
  kind: "WORK",
  identityKey: careerFactIdentity("WORK", existingData),
  data: existingData,
  title: "腾讯 · 产品经理",
}];

function submittedItem(overrides: Partial<DraftItem> = {}): DraftItem {
  return {
    tempId: "item-1",
    kind: "WORK",
    data: { kind: "WORK", company: "腾讯", role: "产品经理", start: "2024-03", end: "2024-09", highlights: ["主导增长实验"] },
    fields: [
      { path: "/company", value: "腾讯", status: "confirmed", quote: "在腾讯", conflictWith: [] },
      { path: "/role", value: "产品经理", status: "ai-inferred", quote: "做产品", conflictWith: [] },
    ],
    identityKey: "stale-key-from-client",
    ...overrides,
  };
}

describe("draft review normalisation", () => {
  it("recomputes identity, conflicts and field rows on the server", () => {
    const result = normalizeDraftForReview({
      items: [submittedItem()],
      sourceType: "USER_NARRATION",
      existing,
    });

    expect(result.items[0].identityKey).toBe(careerFactIdentity("WORK", existingData));
    expect(result.conflicts.some((conflict) => conflict.type === "duplicate")).toBe(true);
    expect(result.items[0].duplicateOf).toBe("fact-1");
    // Pointers the client never sent become pending rows the user still has to confirm.
    const paths = result.items[0].fields.map((field) => field.path);
    expect(paths).toEqual(["/company", "/role", "/start", "/end", "/highlights/0"]);
    const added = result.items[0].fields.find((field) => field.path === "/highlights/0");
    expect(added?.status).toBe("pending");
    expect(added?.quote).toBe(USER_ADDED_QUOTE);
    // The client can never claim an AI inference as a review state.
    expect(result.items[0].fields.find((field) => field.path === "/role")?.status).toBe("pending");
    expect(result.status).toBe("PARTIALLY_CONFIRMED");
  });

  it("never lets an AI_INFERENCE draft be confirmed through the API", () => {
    expect(() => normalizeDraftForReview({
      items: [submittedItem()],
      sourceType: "AI_INFERENCE",
      existing,
    })).toThrow(DraftValidationError);
  });

  it("rejects a revision that points at a fact the user no longer owns", () => {
    expect(() => normalizeDraftForReview({
      items: [submittedItem({ targetFactId: "fact-missing" })],
      sourceType: "USER_NARRATION",
      existing,
    })).toThrow(DraftValidationError);
  });

  it("rejects data that does not match the declared kind", () => {
    expect(() => normalizeDraftForReview({
      items: [submittedItem({ data: { kind: "PROJECT", name: "校园二手平台", role: "前端", highlights: [] } })],
      sourceType: "USER_NARRATION",
      existing,
    })).toThrow(DraftValidationError);
  });

  it("keeps missing required fields in AWAITING_INFO with one batch of questions", () => {
    const result = normalizeDraftForReview({
      items: [submittedItem({
        data: { kind: "WORK", company: "腾讯", role: "", start: "2024-03", end: "", highlights: [] },
        fields: [],
      })],
      sourceType: "USER_NARRATION",
      existing,
    });
    expect(result.status).toBe("AWAITING_INFO");
    expect(result.missingFields).toEqual(["item-1:/role", "item-1:/end"]);
    expect(result.questions).toHaveLength(1);
  });
});
