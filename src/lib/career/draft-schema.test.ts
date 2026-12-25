import { describe, expect, it } from "vitest";

import { createDraftSchema, draftItemSchema, extractionResultSchema, patchDraftSchema } from "./draft-schema";

const item = {
  tempId: "item-1",
  kind: "WORK" as const,
  data: { kind: "WORK" as const, company: "腾讯", role: "产品经理", start: "2024-03", end: "2024-09", highlights: [] },
  fields: [{ path: "/company", value: "腾讯", status: "pending" as const, quote: "我在腾讯做产品经理", conflictWith: [] }],
  identityKey: "work|腾讯|产品经理",
};

describe("story draft schema", () => {
  it("rejects an extracted field without a source quote (no quote, no fact)", () => {
    const withoutQuote = { ...item, fields: [{ ...item.fields[0], quote: "" }] };
    expect(extractionResultSchema.safeParse({ items: [withoutQuote], missingFields: [], questions: [] }).success).toBe(false);
    expect(extractionResultSchema.safeParse({ items: [item], missingFields: [], questions: [] }).success).toBe(true);
  });

  it("rejects a field status outside the allowed review states", () => {
    const invalid = { ...item, fields: [{ ...item.fields[0], status: "auto-confirmed" }] };
    expect(draftItemSchema.safeParse(invalid).success).toBe(false);
  });

  it("only lets the client abandon a draft, never mark it committed", () => {
    expect(patchDraftSchema.safeParse({ status: "COMMITTED" }).success).toBe(false);
    expect(patchDraftSchema.safeParse({ status: "ABANDONED" }).success).toBe(true);
    expect(patchDraftSchema.safeParse({ items: [item], expectedUpdatedAt: "2026-12-24T10:00:00.000Z" }).success).toBe(true);
  });

  it("requires source text and defaults the source type to user narration", () => {
    expect(createDraftSchema.safeParse({ sourceText: "" }).success).toBe(false);
    expect(createDraftSchema.parse({ sourceText: "我在腾讯实习了三个月" }).sourceType).toBe("USER_NARRATION");
  });
});
