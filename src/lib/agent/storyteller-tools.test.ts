import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelMessage } from "ai";

import { commitCareerFacts } from "@/lib/career/commit";
import { careerProfileEnabled } from "@/lib/career/feature";
import { getCareerFact, listCareerFacts, revokeCareerFact } from "@/lib/career/profile-repository";
import { getStoryDraft } from "@/lib/career/storyteller-repository";
import { getPendingCareerDraft, searchCareerProfile, readCareerFact } from "./storyteller-tools";

vi.mock("@/lib/career/commit");
vi.mock("@/lib/career/feature");
vi.mock("@/lib/career/profile-repository");
vi.mock("@/lib/career/storyteller-repository");

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(careerProfileEnabled).mockReturnValue(true);
});

function toolResult(toolName: string, value: unknown, toolCallId = "call"): ModelMessage {
  return {
    role: "tool",
    content: [{ type: "tool-result", toolCallId, toolName, output: { type: "json", value: value as never } }],
  };
}

describe("pending career draft detection", () => {
  it("returns null when no proposal card has completed", () => {
    expect(getPendingCareerDraft([{ role: "user", content: "你好" }])).toBeNull();
    expect(getPendingCareerDraft([toolResult("propose_career_facts", { created: false, itemCount: 0, message: "AI 不可用" })])).toBeNull();
  });

  it("exposes the draft of a completed proposal card", () => {
    const messages = [
      { role: "user", content: "记一下我的实习" } as ModelMessage,
      toolResult("propose_career_facts", { created: true, draftId: "draft-1", itemCount: 1, message: "ok" }),
    ];
    expect(getPendingCareerDraft(messages)).toEqual({ draftId: "draft-1" });
  });

  it("stops exposing a draft once it has been committed", () => {
    const messages = [
      { role: "user", content: "记一下我的实习" } as ModelMessage,
      toolResult("propose_career_facts", { created: true, draftId: "draft-1", itemCount: 1, message: "ok" }, "propose"),
      toolResult("commit_career_facts", { operation: "committed", draftId: "draft-1", factCount: 1, idempotent: false }, "commit"),
    ];
    expect(getPendingCareerDraft(messages)).toBeNull();
  });

  it("keeps a draft retryable when the commit failed, and never mixes up two drafts", () => {
    const failed = [
      { role: "user", content: "记一下" } as ModelMessage,
      toolResult("propose_career_facts", { created: true, draftId: "draft-1", itemCount: 1, message: "ok" }, "propose"),
      toolResult("commit_career_facts", { operation: "failed", draftId: "draft-1" }, "commit"),
    ];
    expect(getPendingCareerDraft(failed)).toEqual({ draftId: "draft-1" });
    const otherDraft = [
      ...failed,
      toolResult("commit_career_facts", { operation: "committed", draftId: "draft-2", factCount: 1 }, "commit-2"),
    ];
    expect(getPendingCareerDraft(otherDraft)).toEqual({ draftId: "draft-1" });
  });

  it("ignores a committed result that precedes the proposal instead of following it", () => {
    const messages = [
      toolResult("commit_career_facts", { operation: "committed", draftId: "draft-1", factCount: 1 }, "old-commit"),
      toolResult("propose_career_facts", { created: true, draftId: "draft-1", itemCount: 1, message: "ok" }, "propose"),
    ];
    expect(getPendingCareerDraft(messages)).toEqual({ draftId: "draft-1" });
  });
});

describe("career read tools", () => {
  it("returns compact summaries without exposing evidence urls or file paths", async () => {
    vi.mocked(listCareerFacts).mockResolvedValue({
      total: 1,
      offset: 0,
      limit: 8,
      hasMore: false,
      records: [{
        id: "fact-1", kind: "INTERNSHIP", status: "CONFIRMED", title: "腾讯产品经理实习",
        startDate: "2024-03", endDate: "2024-09", updatedAt: new Date("2026-12-01"),
        fields: [{ path: "/company", status: "CONFIRMED" }, { path: "/role", status: "PENDING" }],
        sources: [{ id: "s1", type: "USER_NARRATION", quote: "原文", capturedAt: new Date("2026-12-01") }],
        versions: [{ version: 1 }],
      }],
    } as never);

    const result = await searchCareerProfile({ query: "腾讯" });
    expect(result.facts[0]).toMatchObject({ id: "fact-1", confirmedFields: 1, totalFields: 2, latestVersion: 1 });
    expect(JSON.stringify(result)).not.toContain("filePath");
  });

  it("never sends evidence urls or file paths to the model in a full fact read", async () => {
    vi.mocked(getCareerFact).mockResolvedValue({
      id: "fact-1", kind: "INTERNSHIP", status: "CONFIRMED", title: "实习",
      data: { kind: "INTERNSHIP", company: "腾讯" }, startDate: "2024-03", endDate: "2024-09",
      updatedAt: new Date("2026-12-01"),
      fields: [{ path: "/company", status: "CONFIRMED" }],
      sources: [{ type: "USER_NARRATION", quote: "x".repeat(1_000), capturedAt: new Date("2026-12-01") }],
      versions: [{ version: 1 }],
      evidences: [{ evidence: { url: "https://private.example.com/cert", filePath: "/data/private.pdf" } }],
    } as never);

    const result = await readCareerFact({ factId: "fact-1" });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("private.example.com");
    expect(serialized).not.toContain("private.pdf");
    expect(result.fact?.evidenceCount).toBe(1);
    expect(result.fact?.sources[0].quote.length).toBeLessThanOrEqual(300);
  });

  it("returns a null fact instead of throwing for an unknown id", async () => {
    vi.mocked(getCareerFact).mockResolvedValue(null as never);
    await expect(readCareerFact({ factId: "missing" })).resolves.toEqual({ fact: null });
  });

  it("refuses every career tool when the career profile feature is disabled", async () => {
    vi.mocked(careerProfileEnabled).mockReturnValue(false);
    await expect(searchCareerProfile({ query: "" })).rejects.toThrow();
    expect(listCareerFacts).not.toHaveBeenCalled();
  });
});

describe("career write tools", () => {
  it("commits with the draft's own idempotency key so approval replays create no duplicates", async () => {
    vi.mocked(getStoryDraft).mockResolvedValue({ id: "draft-1", idempotencyKey: "key-1" } as never);
    vi.mocked(commitCareerFacts).mockResolvedValue({ committed: true, factIds: ["fact-1"], idempotent: false });
    const { commitCareerFactsForAgent } = await import("./storyteller-tools");

    const result = await commitCareerFactsForAgent({ draftId: "draft-1" });
    expect(commitCareerFacts).toHaveBeenCalledExactlyOnceWith("draft-1", "key-1");
    expect(result).toMatchObject({ operation: "committed", factCount: 1, idempotent: false });
  });

  it("rejects a commit for a draft the current user cannot read", async () => {
    vi.mocked(getStoryDraft).mockResolvedValue(null as never);
    const { commitCareerFactsForAgent } = await import("./storyteller-tools");
    await expect(commitCareerFactsForAgent({ draftId: "someone-elses-draft" })).rejects.toThrow();
    expect(commitCareerFacts).not.toHaveBeenCalled();
  });

  it("revokes an already revoked fact idempotently without writing a second version", async () => {
    vi.mocked(getCareerFact).mockResolvedValue({ id: "fact-1", status: "REVOKED", title: "实习" } as never);
    const { revokeCareerFactForAgent } = await import("./storyteller-tools");
    const result = await revokeCareerFactForAgent({ factId: "fact-1" });
    expect(revokeCareerFact).not.toHaveBeenCalled();
    expect(result).toMatchObject({ operation: "revoked", idempotent: true });
  });
});
