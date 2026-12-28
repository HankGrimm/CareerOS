import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";

import { requireUserId } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";

import { buildPendingDraftFromDump } from "./collector-prompt";
import { DraftValidationError, normalizeDraftForReview } from "./draft-normalize";
import type { DraftItem } from "./draft-schema";
import { extractCareerDraft } from "./extraction-task";
import { careerFactDataSchema, type CareerSourceType } from "./fact-schema";
import type { ExistingFactIdentity } from "./fact-identity";
import { computeDraftStatus } from "./missing-fields";
import {
  CareerFactConflictError, CareerFactValidationError, ensureCareerProfile,
} from "./profile-repository";

function jsonInput(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;
}

export interface CreateStoryDraftInput {
  sourceText: string;
  sourceType: "USER_NARRATION" | "RESUME_IMPORT" | "INTERVIEW_ANSWER" | "MANUAL_ENTRY";
  threadId?: string;
  messageId?: string;
  interviewSessionId?: string;
  questionId?: string;
  resumeVersionId?: string;
  kindHint?: "EDUCATION" | "WORK" | "INTERNSHIP" | "PROJECT" | "COMPETITION" | "AWARD" | "SKILL" | "COURSE" | "VOLUNTEER" | "OTHER";
  targetFactId?: string;
}

async function loadExistingFactIdentities(userId: string): Promise<ExistingFactIdentity[]> {
  const facts = await prisma.careerFact.findMany({
    where: { deletedAt: null, userId },
    select: { id: true, kind: true, identityKey: true, data: true, title: true },
  });
  return facts.map((fact) => ({
    id: fact.id,
    kind: fact.kind,
    identityKey: fact.identityKey,
    data: careerFactDataSchema.parse(fact.data),
    title: fact.title,
  }));
}

export async function createStoryDraft(input: CreateStoryDraftInput) {
  const userId = await requireUserId();
  const profile = await ensureCareerProfile();
  const existingFacts = await loadExistingFactIdentities(userId);

  const dumped = buildPendingDraftFromDump({
    sourceText: input.sourceText,
    existingFacts,
    targetFactId: input.targetFactId,
  });
  const outcome = dumped ?? await extractCareerDraft({
    sourceText: input.sourceText,
    sourceType: input.sourceType,
    kindHint: input.kindHint,
    targetFactId: input.targetFactId,
    existingFacts,
  });

  if (!outcome.ok || outcome.items.length === 0) {
    return { draft: null, message: outcome.message, extracted: false };
  }

  const status = computeDraftStatus(
    outcome.items,
    outcome.missingFields,
    outcome.items.some((item) => item.fields.some((f) => f.status === "confirmed" || f.status === "user-edited")),
  );

  const draft = await prisma.careerStoryDraft.create({
    data: {
      userId,
      profileId: profile.id,
      status,
      sourceText: input.sourceText,
      sourceType: input.sourceType,
      threadId: input.threadId ?? "",
      messageId: input.messageId ?? "",
      interviewSessionId: input.interviewSessionId ?? "",
      questionId: input.questionId ?? "",
      resumeVersionId: input.resumeVersionId ?? "",
      items: jsonInput(outcome.items),
      missingFields: jsonInput(outcome.missingFields),
      conflicts: jsonInput(outcome.conflicts),
      questions: jsonInput(outcome.questions),
      idempotencyKey: randomUUID(),
      committedFactIds: jsonInput([]),
    },
  });
  return { draft, message: outcome.message, extracted: true };
}

export async function listStoryDrafts() {
  await ensureCareerProfile();
  return prisma.careerStoryDraft.findMany({
    orderBy: { updatedAt: "desc" },
    take: 30,
    select: {
      id: true, status: true, sourceType: true, sourceText: true,
      questions: true, missingFields: true, conflicts: true,
      createdAt: true, updatedAt: true, committedAt: true,
    },
  });
}

export async function getStoryDraft(id: string) {
  await ensureCareerProfile();
  return prisma.careerStoryDraft.findFirst({ where: { id } });
}

export async function patchStoryDraft(
  id: string,
  patch: { items?: DraftItem[]; status?: "ABANDONED"; expectedUpdatedAt?: string },
) {
  const userId = await requireUserId();
  const existing = await prisma.careerStoryDraft.findFirst({ where: { id, userId } });
  if (!existing) return null;
  if (existing.status === "COMMITTED" || existing.status === "ABANDONED") {
    throw new CareerFactValidationError("已提交或已放弃的草稿不能再修改。");
  }
  if (patch.expectedUpdatedAt && new Date(patch.expectedUpdatedAt).getTime() !== existing.updatedAt.getTime()) {
    throw new CareerFactConflictError("草稿已被其他操作更新，请刷新后重试。");
  }

  const data: Prisma.CareerStoryDraftUpdateInput = {};
  if (patch.items) {
    let normalized;
    try {
      normalized = normalizeDraftForReview({
        items: patch.items,
        sourceType: existing.sourceType as CareerSourceType,
        existing: await loadExistingFactIdentities(userId),
      });
    } catch (error) {
      if (error instanceof DraftValidationError) throw new CareerFactValidationError(error.message);
      throw error;
    }
    data.items = jsonInput(normalized.items);
    data.conflicts = jsonInput(normalized.conflicts);
    data.missingFields = jsonInput(normalized.missingFields);
    data.questions = jsonInput(normalized.questions);
    data.status = normalized.status;
  }
  if (patch.status === "ABANDONED") data.status = "ABANDONED";

  return prisma.careerStoryDraft.update({ where: { id }, data });
}

export async function abandonStoryDraft(id: string) {
  const userId = await requireUserId();
  const updated = await prisma.careerStoryDraft.updateMany({
    where: { id, userId, status: { notIn: ["COMMITTED", "ABANDONED"] } },
    data: { status: "ABANDONED" },
  });
  return updated.count === 1;
}
