import { z } from "zod";
import type { ModelMessage } from "ai";

import { commitCareerFacts } from "@/lib/career/commit";
import { careerFactKindSchema, careerFactStatusSchema } from "@/lib/career/fact-schema";
import { careerProfileEnabled } from "@/lib/career/feature";
import { getCareerFact, listCareerFacts, revokeCareerFact } from "@/lib/career/profile-repository";
import { getStoryDraft } from "@/lib/career/storyteller-repository";

/**
 * P4 Agent tool layer for the Career Storyteller (MIGRATION_PLAN.md §5).
 * Read tools return compact, privacy-filtered summaries; write tools only run
 * after the SDK approval boundary; the proposal is a configuration card whose
 * draft is persisted through the independent /api/career/drafts route.
 */

const PROFILE_HREF = "/profile";
const QUOTE_EXCERPT_LIMIT = 300;

function assertCareerProfileEnabled() {
  if (!careerProfileEnabled()) throw new Error("职业画像功能未启用，无法执行这个操作。");
}

export const searchCareerProfileSchema = z.object({
  query: z.string().trim().max(200).default("").describe("Keywords matched against fact titles, dates and identity. Leave empty only when the user asks for recent facts."),
  kind: careerFactKindSchema.optional().describe("Optional exact fact-kind filter."),
  status: careerFactStatusSchema.optional().describe("Optional exact fact-status filter."),
  offset: z.number().int().min(0).max(10_000).default(0).describe("Result offset for pagination."),
  limit: z.number().int().min(1).max(20).default(8).describe("Number of fact summaries to return, up to 20."),
});

export const getCareerFactSchema = z.object({
  factId: z.string().trim().min(1).describe("Exact fact ID returned by search_career_profile."),
});

export const proposeCareerFactsSchema = z.object({
  sourceText: z.string().trim().min(20).max(30_000).describe("Only the experience the user actually narrated, pasted or typed. Do not add inferred facts, numbers, or dates."),
  kindHint: careerFactKindSchema.optional().describe("Kind hint only when the user clearly stated the experience type."),
  summary: z.string().trim().min(1).max(240).describe("Short user-facing summary of what this narration will become, shown on the proposal card."),
  reason: z.string().trim().min(1).max(240).describe("Why this narration should become career facts now."),
});

/** The proposal card never writes facts; the draft is created via POST /api/career/drafts and its receipt is returned here. */
export const proposeCareerFactsOutputSchema = z.object({
  created: z.boolean(),
  draftId: z.string().optional(),
  status: z.string().optional(),
  itemCount: z.number().int().min(0),
  href: z.string().optional(),
  message: z.string(),
});

export const commitCareerFactsSchema = z.object({
  draftId: z.string().trim().min(1).describe("Exact draft ID returned by the completed propose_career_facts card."),
});

export const revokeCareerFactSchema = z.object({
  factId: z.string().trim().min(1).describe("Exact fact ID returned by search_career_profile or get_career_fact in this conversation."),
});

/** Reserved for P5 (career expression layer); intentionally not registered as an agent tool in P4. */
export const generateCareerExpressionSchema = z.object({
  factIds: z.array(z.string().min(1)).min(1).max(20),
  format: z.enum(["resume_section", "self_introduction", "social_bio", "linkedin_summary", "portfolio_intro", "cover_letter"]),
});

const CONFIRMED_FIELD_STATUSES = new Set(["CONFIRMED", "USER_EDITED"]);

export async function searchCareerProfile(input: z.input<typeof searchCareerProfileSchema>) {
  assertCareerProfileEnabled();
  const search = searchCareerProfileSchema.parse(input);
  const page = await listCareerFacts({
    q: search.query,
    kind: search.kind,
    status: search.status,
    limit: search.limit,
    offset: search.offset,
  });
  return {
    total: page.total,
    offset: page.offset,
    hasMore: page.hasMore,
    facts: page.records.map((fact) => ({
      id: fact.id,
      kind: fact.kind,
      status: fact.status,
      title: fact.title,
      startDate: fact.startDate,
      endDate: fact.endDate,
      confirmedFields: fact.fields.filter((field) => CONFIRMED_FIELD_STATUSES.has(field.status)).length,
      totalFields: fact.fields.length,
      sourceCount: fact.sources.length,
      latestVersion: fact.versions[0]?.version ?? 0,
      updatedAt: fact.updatedAt,
    })),
  };
}

export async function readCareerFact(input: z.input<typeof getCareerFactSchema>) {
  assertCareerProfileEnabled();
  const { factId } = getCareerFactSchema.parse(input);
  const fact = await getCareerFact(factId);
  if (!fact) return { fact: null };
  return {
    fact: {
      id: fact.id,
      kind: fact.kind,
      status: fact.status,
      title: fact.title,
      data: fact.data,
      startDate: fact.startDate,
      endDate: fact.endDate,
      fields: fact.fields.map((field) => ({ path: field.path, status: field.status })),
      sources: fact.sources.slice(0, 5).map((source) => ({
        type: source.type,
        quote: source.quote.slice(0, QUOTE_EXCERPT_LIMIT),
        capturedAt: source.capturedAt,
      })),
      versionCount: fact.versions.length,
      // Evidence urls and file paths are deliberately never sent to the model.
      evidenceCount: fact.evidences.length,
      updatedAt: fact.updatedAt,
    },
  };
}

export async function commitCareerFactsForAgent(input: z.input<typeof commitCareerFactsSchema>) {
  assertCareerProfileEnabled();
  const { draftId } = commitCareerFactsSchema.parse(input);
  // The idempotency key travels with the draft; committing with it makes approval
  // replays idempotent (no duplicate facts) and cross-user drafts unreadable.
  const draft = await getStoryDraft(draftId);
  if (!draft) throw new Error("未找到这份草稿，请重新发起经历采集。");
  const result = await commitCareerFacts(draft.id, draft.idempotencyKey);
  return {
    operation: "committed" as const,
    draftId: draft.id,
    factCount: result.factIds.length,
    idempotent: result.idempotent,
    href: PROFILE_HREF,
  };
}

export async function revokeCareerFactForAgent(input: z.input<typeof revokeCareerFactSchema>) {
  assertCareerProfileEnabled();
  const { factId } = revokeCareerFactSchema.parse(input);
  const existing = await getCareerFact(factId);
  if (!existing) throw new Error("未找到这条经历，请重新搜索后再试。");
  if (existing.status === "REVOKED") {
    return { operation: "revoked" as const, factId: existing.id, factTitle: existing.title, idempotent: true, href: PROFILE_HREF };
  }
  const revoked = await revokeCareerFact(factId);
  if (!revoked) throw new Error("撤回失败，请刷新后重试。");
  return { operation: "revoked" as const, factId: revoked.id, factTitle: revoked.title, idempotent: false, href: PROFILE_HREF };
}

type ToolResultPart = {
  type?: string;
  toolName?: string;
  output?: { type?: string; value?: unknown };
};

function toolJsonOutput(output: unknown): Record<string, unknown> | null {
  if (!output || typeof output !== "object") return null;
  const typed = output as { type?: unknown; value?: unknown };
  if (typed.type !== "json" || !typed.value || typeof typed.value !== "object") return null;
  return typed.value as Record<string, unknown>;
}

/**
 * The draft of the latest completed proposal card that has no successful commit yet.
 * Failed commits keep the draft retryable — the model must not retry in the same
 * turn (rule 9), but the user may request a retry in a later turn.
 */
export function getPendingCareerDraft(messages: ModelMessage[]): { draftId: string } | null {
  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = messages[messageIndex];
    if (message.role !== "tool" || !Array.isArray(message.content)) continue;
    for (let partIndex = message.content.length - 1; partIndex >= 0; partIndex -= 1) {
      const part = message.content[partIndex] as ToolResultPart;
      if (part.type !== "tool-result" || part.toolName !== "propose_career_facts") continue;
      const output = toolJsonOutput(part.output);
      if (output?.created !== true || typeof output.draftId !== "string") continue;
      return hasCommittedDraft(messages, messageIndex, partIndex, output.draftId) ? null : { draftId: output.draftId };
    }
  }
  return null;
}

function hasCommittedDraft(
  messages: ModelMessage[],
  proposeMessageIndex: number,
  proposePartIndex: number,
  draftId: string,
) {
  for (let messageIndex = messages.length - 1; messageIndex >= proposeMessageIndex; messageIndex -= 1) {
    const message = messages[messageIndex];
    if (message.role !== "tool" || !Array.isArray(message.content)) continue;
    const firstPart = messageIndex === proposeMessageIndex
      ? proposePartIndex + 1
      : message.content.length - 1;
    for (let partIndex = Math.min(firstPart, message.content.length - 1); partIndex >= 0; partIndex -= 1) {
      const part = message.content[partIndex] as ToolResultPart;
      if (part.type !== "tool-result" || part.toolName !== "commit_career_facts") continue;
      const output = toolJsonOutput(part.output);
      if (output?.operation === "committed" && output.draftId === draftId) return true;
    }
  }
  return false;
}
