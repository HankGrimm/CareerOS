import { describe, expect, it } from "vitest";

import { DraftCommitError, assertDraftCommittable, unresolvedBlockingConflicts } from "./commit-gates";
import type { DraftConflict, DraftItem } from "./draft-schema";

function workItem(overrides: Partial<DraftItem> = {}): DraftItem {
  const data = { kind: "WORK" as const, company: "腾讯", role: "产品经理", start: "2024-03", end: "2024-09", highlights: [] };
  return {
    tempId: "item-1",
    kind: "WORK",
    data,
    fields: [
      { path: "/company", value: data.company, status: "confirmed", quote: "在腾讯", conflictWith: [] },
      { path: "/role", value: data.role, status: "confirmed", quote: "做产品经理", conflictWith: [] },
      { path: "/start", value: data.start, status: "user-edited", quote: "2024年3月入职", conflictWith: [] },
      { path: "/end", value: data.end, status: "confirmed", quote: "2024年9月离职", conflictWith: [] },
    ],
    identityKey: "work|腾讯|产品经理",
    ...overrides,
  };
}

function expectReject(run: () => void, fragment: string) {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(DraftCommitError);
    expect((error as Error).message).toContain(fragment);
    return;
  }
  throw new Error("expected the commit gate to reject");
}

describe("draft commit gates", () => {
  it("accepts a fully confirmed batch and ignores the structural kind pointer", () => {
    expect(() => assertDraftCommittable({ items: [workItem()], conflicts: [], sourceType: "USER_NARRATION" })).not.toThrow();
  });

  it("rejects the whole batch when a single field is still pending", () => {
    const item = workItem();
    item.fields[1] = { ...item.fields[1], status: "pending" };
    expectReject(() => assertDraftCommittable({ items: [item], conflicts: [], sourceType: "USER_NARRATION" }), "/role");
  });

  it("rejects a batch with a missing required field", () => {
    const item = workItem();
    item.data = { kind: "WORK", company: "腾讯", role: "产品经理", start: "2024-03", end: "", highlights: [] };
    expectReject(() => assertDraftCommittable({ items: [item], conflicts: [], sourceType: "USER_NARRATION" }), "/end");
  });

  it("never lets AI inference alone become a formal fact", () => {
    expectReject(() => assertDraftCommittable({ items: [workItem()], conflicts: [], sourceType: "AI_INFERENCE" }), "AI 推断");
  });

  it("rejects an empty draft and invalid data", () => {
    expectReject(() => assertDraftCommittable({ items: [], conflicts: [], sourceType: "USER_NARRATION" }), "没有可提交");
    const broken = workItem();
    broken.data = { kind: "WORK", company: "腾讯" } as never;
    expectReject(() => assertDraftCommittable({ items: [broken], conflicts: [], sourceType: "USER_NARRATION" }), "不合法");
  });

  it("blocks unresolved duplicates but not timeline overlap", () => {
    const duplicate: DraftConflict = { type: "duplicate", factId: "fact-1", note: "已有相同经历" };
    const overlap: DraftConflict = { type: "timeline-overlap", factId: "fact-2", note: "时间重叠" };
    expect(unresolvedBlockingConflicts([workItem()], [duplicate, overlap])).toEqual([duplicate]);
    expectReject(
      () => assertDraftCommittable({ items: [workItem()], conflicts: [duplicate], sourceType: "USER_NARRATION" }),
      "未解决的冲突",
    );
    expect(() => assertDraftCommittable({ items: [workItem()], conflicts: [overlap], sourceType: "USER_NARRATION" })).not.toThrow();
  });

  it("treats a conflict as resolved once the user chose to revise that fact", () => {
    const mismatch: DraftConflict = { type: "field-mismatch", factId: "fact-1", path: "/team", note: "不一致" };
    const revising = workItem({ targetFactId: "fact-1" });
    expect(unresolvedBlockingConflicts([revising], [mismatch])).toEqual([]);
    expect(() => assertDraftCommittable({ items: [revising], conflicts: [mismatch], sourceType: "USER_NARRATION" })).not.toThrow();
  });
});
