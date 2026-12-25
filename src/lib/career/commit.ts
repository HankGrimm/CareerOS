import { Prisma } from "@prisma/client";

import { requireUserId } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";

import { DraftCommitError, assertDraftCommittable } from "./commit-gates";
import type { DraftConflict, DraftItem } from "./draft-schema";
import { careerFactIdentity } from "./fact-identity";
import {
  factDates, factFieldPointers, factTitle, parseFactData, reviewableFieldPointers,
  type CareerFieldStatus, type CareerSourceType,
} from "./fact-schema";

export { DraftCommitError };

function jsonInput(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;
}

function toFieldStatus(status: DraftItem["fields"][number]["status"]): CareerFieldStatus {
  switch (status) {
    case "confirmed": return "CONFIRMED";
    case "user-edited": return "USER_EDITED";
    case "rejected": return "REJECTED";
    case "pending": return "PENDING";
    case "ai-inferred": return "AI_INFERRED";
  }
}

function quoteOf(item: DraftItem): string {
  return item.fields.map((field) => field.quote).filter(Boolean).join("\n").slice(0, 30000);
}

/**
 * Three gates before a proposal becomes a formal career fact (see commit-gates.ts):
 * field gate, conflict gate, source gate — plus a transactional idempotency key so
 * approval replays produce zero duplicate facts.
 */
export async function commitCareerFacts(draftId: string, idempotencyKey: string) {
  const userId = await requireUserId();
  return prisma.$transaction(async (tx) => {
    const draft = await tx.careerStoryDraft.findFirst({ where: { id: draftId, userId } });
    if (!draft) throw new DraftCommitError("未找到这份草稿。", 404);

    if (draft.status === "COMMITTED") {
      if (draft.idempotencyKey !== idempotencyKey) {
        throw new DraftCommitError("这份草稿已通过另一次提交入库。", 409);
      }
      return { committed: true, factIds: draft.committedFactIds as string[], idempotent: true };
    }
    if (draft.status === "ABANDONED" || draft.idempotencyKey !== idempotencyKey) {
      throw new DraftCommitError("草稿状态或幂等键不匹配，请重新生成草稿。", 409);
    }

    const items = draft.items as unknown as DraftItem[];
    const conflicts = draft.conflicts as unknown as DraftConflict[];
    assertDraftCommittable({
      items,
      conflicts,
      sourceType: draft.sourceType as CareerSourceType,
    });

    const profile = await tx.careerProfile.findUnique({ where: { userId } });
    if (!profile) throw new DraftCommitError("未找到你的职业画像，请刷新后重试。", 404);

    const now = new Date();
    const createdIds: string[] = [];
    for (const item of items) {
      const data = parseFactData(item.data);
      const dates = factDates(data);
      const allPointers = factFieldPointers(data as unknown as Record<string, unknown>);
      const pointers = reviewableFieldPointers(data as unknown as Record<string, unknown>);
      const fieldByPath = new Map(item.fields.map((field) => [field.path, field]));
      const identityKey = careerFactIdentity(data.kind, data);

      if (item.targetFactId) {
        const existing = await tx.careerFact.findFirst({ where: { id: item.targetFactId, userId, deletedAt: null } });
        if (!existing) throw new DraftCommitError("待修订的事实已不存在。", 404);
        const latest = await tx.careerFactVersion.findFirst({
          where: { factId: existing.id },
          orderBy: { version: "desc" },
        });
        const source = await tx.careerFactSource.create({
          data: {
            userId, factId: existing.id, type: draft.sourceType,
            refType: draft.threadId ? "agentThread" : "",
            refId: draft.threadId || "",
            quote: quoteOf(item),
          },
        });
        await tx.careerFact.update({
          where: { id: existing.id },
          data: {
            data: jsonInput(data), title: factTitle(data), ...dates,
            identityKey, kind: data.kind,
            status: "CONFIRMED", confirmedAt: now, confirmedBy: "user",
          },
        });
        for (const path of pointers) {
          const field = fieldByPath.get(path);
          await tx.careerFactField.upsert({
            where: { factId_path: { factId: existing.id, path } },
            create: {
              userId, factId: existing.id, path,
              status: toFieldStatus(field?.status ?? "confirmed"),
              value: jsonInput(field?.value),
              sourceId: source.id, confirmedAt: now,
            },
            update: {
              status: toFieldStatus(field?.status ?? "confirmed"),
              value: jsonInput(field?.value),
              sourceId: source.id, confirmedAt: now,
            },
          });
        }
        await tx.careerFactField.deleteMany({
          where: { factId: existing.id, path: { notIn: allPointers } },
        });
        await tx.careerFactVersion.create({
          data: {
            userId, factId: existing.id, version: (latest?.version ?? 0) + 1,
            data: jsonInput(data), status: "CONFIRMED", changeReason: "user-edit", actor: "user",
          },
        });
        createdIds.push(existing.id);
        continue;
      }

      // Defence in depth: a concurrent commit may have created the same identity already.
      const duplicate = await tx.careerFact.findFirst({ where: { userId, identityKey, deletedAt: null } });
      if (duplicate) throw new DraftCommitError("已存在相同经历，请改为修订已有事实。", 409);

      const fact = await tx.careerFact.create({
        data: {
          userId, profileId: profile.id, kind: data.kind, status: "CONFIRMED",
          title: factTitle(data), data: jsonInput(data),
          identityKey, startDate: dates.startDate, endDate: dates.endDate,
          confirmedAt: now, confirmedBy: "user",
        },
      });
      const source = await tx.careerFactSource.create({
        data: {
          userId, factId: fact.id, type: draft.sourceType,
          refType: draft.threadId ? "agentThread" : "",
          refId: draft.threadId || "",
          quote: quoteOf(item),
        },
      });
      await tx.careerFactField.createMany({
        data: pointers.map((path) => {
          const field = fieldByPath.get(path);
          return {
            userId, factId: fact.id, path,
            status: toFieldStatus(field?.status ?? "confirmed"),
            value: jsonInput(field?.value),
            sourceId: source.id,
            confirmedAt: now,
          };
        }),
      });
      await tx.careerFactVersion.create({
        data: {
          userId, factId: fact.id, version: 1,
          data: jsonInput(data), status: "CONFIRMED", changeReason: "user-confirm", actor: "user",
        },
      });
      createdIds.push(fact.id);
    }

    const claimed = await tx.careerStoryDraft.updateMany({
      where: { id: draftId, userId, status: draft.status },
      data: {
        status: "COMMITTED",
        committedAt: now,
        committedFactIds: jsonInput(createdIds),
      },
    });
    if (claimed.count !== 1) throw new DraftCommitError("并发提交冲突，请刷新后重试。", 409);

    return { committed: true, factIds: createdIds, idempotent: false };
  });
}
