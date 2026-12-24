import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";

import { requireUserId } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";

import {
  CONFIRMED_FIELD_STATUSES,
  factDates,
  factFieldPointers,
  factTitle,
  missingRequiredFields,
  parseFactData,
  type CareerFactData,
  type CareerFactKind,
  type CareerEvidenceKind,
  type CareerFactStatus,
  type CareerFieldStatus,
  type CareerSourceType,
} from "./fact-schema";
import { careerFactIdentity } from "./fact-identity";

export class CareerFactConflictError extends Error {
  constructor(message = "这条经历已被其他操作更新，请刷新后重试。") {
    super(message);
    this.name = "CareerFactConflictError";
  }
}

export class CareerFactValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CareerFactValidationError";
  }
}

type Db = typeof prisma | Prisma.TransactionClient;

function jsonInput(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

const ALLOWED_FIELD_TRANSITIONS: Record<CareerFieldStatus, CareerFieldStatus[]> = {
  AI_INFERRED: ["PENDING", "USER_EDITED", "REJECTED"],
  PENDING: ["CONFIRMED", "USER_EDITED", "REJECTED"],
  CONFIRMED: ["USER_EDITED", "REJECTED"],
  USER_EDITED: ["CONFIRMED", "REJECTED"],
  REJECTED: ["PENDING", "USER_EDITED"],
};

function assertFieldTransition(from: CareerFieldStatus, to: CareerFieldStatus, onlyAiInferenceSource: boolean) {
  if (from === to) return;
  if (!ALLOWED_FIELD_TRANSITIONS[from].includes(to)) {
    throw new CareerFactValidationError(`字段状态不能从 ${from} 迁移到 ${to}。`);
  }
  // AI_INFERENCE sources can never directly become CONFIRMED; a user must edit or supply a quote.
  if (onlyAiInferenceSource && to === "CONFIRMED" && from === "AI_INFERRED") {
    throw new CareerFactValidationError("AI 推断的字段必须先展示给用户确认，不能自动成为正式事实。");
  }
  if (onlyAiInferenceSource && to === "CONFIRMED") {
    throw new CareerFactValidationError("仅来自 AI 推断的字段不能直接确认，请补充原文或亲自修改。");
  }
}

export async function ensureCareerProfile(db: Db = prisma) {
  const userId = await requireUserId();
  return db.careerProfile.upsert({
    where: { userId },
    create: { userId, name: "", headline: "" },
    update: {},
  });
}

export interface FactListOptions {
  kind?: CareerFactKind;
  status?: CareerFactStatus;
  q?: string;
  limit?: number;
  offset?: number;
}

export async function listCareerFacts(options: FactListOptions = {}) {
  await ensureCareerProfile();
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 20);
  const offset = Math.max(options.offset ?? 0, 0);
  const where: Prisma.CareerFactWhereInput = { deletedAt: null };
  if (options.kind) where.kind = options.kind;
  if (options.status) where.status = options.status;
  if (options.q?.trim()) {
    const q = options.q.trim();
    where.OR = [
      { title: { contains: q } },
      { identityKey: { contains: q } },
      { startDate: { contains: q } },
      { endDate: { contains: q } },
    ];
  }
  const [total, records] = await Promise.all([
    prisma.careerFact.count({ where }),
    prisma.careerFact.findMany({
      where,
      orderBy: [{ sortOrder: "asc" }, { updatedAt: "desc" }],
      skip: offset,
      take: limit,
      include: {
        fields: { orderBy: { path: "asc" } },
        sources: { orderBy: { capturedAt: "desc" } },
        versions: { orderBy: { version: "desc" }, take: 1 },
      },
    }),
  ]);
  return { total, offset, limit, hasMore: offset + records.length < total, records };
}

export async function getCareerFact(id: string) {
  await ensureCareerProfile();
  return prisma.careerFact.findFirst({
    where: { id, deletedAt: null },
    include: {
      fields: { orderBy: { path: "asc" } },
      sources: { orderBy: { capturedAt: "desc" } },
      versions: { orderBy: { version: "desc" } },
      evidences: { include: { evidence: true } },
    },
  });
}

export interface CreateCareerFactInput {
  kind: CareerFactKind;
  data: CareerFactData;
  status?: CareerFactStatus;
  source: {
    type: CareerSourceType;
    refType?: string;
    refId?: string;
    quote?: string;
    note?: string;
  };
  initialFieldStatus?: CareerFieldStatus;
  sortOrder?: number;
}

const QUOTE_REQUIRED_SOURCES = new Set<CareerSourceType>([
  "USER_NARRATION", "RESUME_IMPORT", "INTERVIEW_ANSWER",
]);

export async function createCareerFact(input: CreateCareerFactInput) {
  const userId = await requireUserId();
  const profile = await ensureCareerProfile();
  const data = parseFactData(input.data);
  const status = input.status ?? "PENDING";
  const fieldStatus = input.initialFieldStatus ?? (status === "CONFIRMED" ? "CONFIRMED" : input.source.type === "AI_INFERENCE" ? "AI_INFERRED" : "PENDING");

  if (QUOTE_REQUIRED_SOURCES.has(input.source.type) && !input.source.quote?.trim()) {
    throw new CareerFactValidationError("该来源必须提供原文摘录（quote）。");
  }
  if (status === "CONFIRMED" && input.source.type === "AI_INFERENCE") {
    throw new CareerFactValidationError("AI 推断的内容不能直接确认为正式职业事实。");
  }
  const missing = missingRequiredFields(data as unknown as Partial<Record<string, unknown>>, data.kind);
  if (status === "CONFIRMED" && missing.length > 0) {
    throw new CareerFactValidationError(`必填字段缺失：${missing.join(", ")}`);
  }

  const identityKey = careerFactIdentity(data.kind, data);
  const dates = factDates(data);
  const pointers = factFieldPointers(data as unknown as Record<string, unknown>);
  const now = new Date();

  return prisma.$transaction(async (tx) => {
    const fact = await tx.careerFact.create({
      data: {
        userId,
        profileId: profile.id,
        kind: data.kind,
        status,
        title: factTitle(data),
        data: jsonInput(data),
        identityKey,
        sortOrder: input.sortOrder ?? 0,
        startDate: dates.startDate,
        endDate: dates.endDate,
        confirmedAt: status === "CONFIRMED" ? now : null,
        confirmedBy: status === "CONFIRMED" ? "user" : null,
      },
    });

    const source = await tx.careerFactSource.create({
      data: {
        userId,
        factId: fact.id,
        type: input.source.type,
        refType: input.source.refType ?? "",
        refId: input.source.refId ?? "",
        quote: input.source.quote ?? "",
        note: input.source.note ?? "",
      },
    });

    await tx.careerFactField.createMany({
      data: pointers.map((path) => ({
        userId,
        factId: fact.id,
        path,
        status: fieldStatus,
        value: jsonInput(path.split("/").slice(1).reduce<unknown>((acc, part) => {
          const key = part.replace(/~1/g, "/").replace(/~0/g, "~");
          return acc && typeof acc === "object" ? (acc as Record<string, unknown>)[key] : undefined;
        }, data)),
        sourceId: source.id,
        confirmedAt: fieldStatus === "CONFIRMED" || fieldStatus === "USER_EDITED" ? now : null,
      })),
    });

    await tx.careerFactVersion.create({
      data: {
        userId,
        factId: fact.id,
        version: 1,
        data: jsonInput(data),
        status,
        changeReason: input.source.type === "RESUME_IMPORT" ? "import" : "user-confirm",
        actor: input.source.type === "AI_INFERENCE" ? "ai" : "user",
      },
    });

    return fact;
  });
}

export interface FieldUpdate {
  path: string;
  status: CareerFieldStatus;
  value?: unknown;
  note?: string;
}

export async function updateCareerFactFields(
  id: string,
  updates: FieldUpdate[],
  expectedUpdatedAt?: Date,
) {
  const userId = await requireUserId();
  await ensureCareerProfile();
  const now = new Date();

  return prisma.$transaction(async (tx) => {
    const fact = await tx.careerFact.findFirst({ where: { id, deletedAt: null } });
    if (!fact) return null;
    if (expectedUpdatedAt && fact.updatedAt.getTime() !== expectedUpdatedAt.getTime()) {
      throw new CareerFactConflictError();
    }

    const fields = await tx.careerFactField.findMany({ where: { factId: id, userId } });
    const sources = await tx.careerFactSource.findMany({ where: { factId: id, userId } });
    const fieldByPath = new Map(fields.map((f) => [f.path, f]));
    const data = structuredClone(fact.data as Record<string, unknown>);

    for (const update of updates) {
      const existing = fieldByPath.get(update.path);
      if (!existing) throw new CareerFactValidationError(`字段不存在：${update.path}`);
      const onlyAiInferenceSource = sources.length > 0 && sources.every((s) => s.type === "AI_INFERENCE");
      assertFieldTransition(existing.status, update.status, onlyAiInferenceSource);

      if (update.value !== undefined) {
        const parts = update.path.split("/").slice(1).map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
        let cursor = data as Record<string, unknown>;
        for (const part of parts.slice(0, -1)) {
          if (cursor[part] === null || typeof cursor[part] !== "object") cursor[part] = {};
          cursor = cursor[part] as Record<string, unknown>;
        }
        cursor[parts[parts.length - 1]] = update.value;
      }
      await tx.careerFactField.update({
        where: { id: existing.id },
        data: {
          status: update.status,
          value: update.value !== undefined ? jsonInput(update.value) : existing.value ?? undefined,
          note: update.note ?? existing.note,
          confirmedAt: CONFIRMED_FIELD_STATUSES.has(update.status) ? now : null,
        },
      });
    }

    const validated = parseFactData(data);
    const allFields = await tx.careerFactField.findMany({ where: { factId: id, userId } });
    const required = missingRequiredFields(data, validated.kind);
    const requiredConfirmed = required.length === 0 && allFields
      .filter((f) => required.includes(f.path))
      .every((f) => CONFIRMED_FIELD_STATUSES.has(f.status));
    const hasRejected = allFields.some((f) => f.status === "REJECTED");
    const nextStatus: CareerFactStatus = hasRejected
      ? "DISPUTED"
      : requiredConfirmed
        ? "CONFIRMED"
        : "PENDING";

    const updated = await tx.careerFact.updateMany({
      where: { id, userId, ...(expectedUpdatedAt ? { updatedAt: expectedUpdatedAt } : {}) },
      data: {
        data: jsonInput(validated),
        title: factTitle(validated),
        ...factDates(validated),
        identityKey: careerFactIdentity(validated.kind, validated),
        status: nextStatus,
        confirmedAt: nextStatus === "CONFIRMED" ? fact.confirmedAt ?? now : null,
        confirmedBy: nextStatus === "CONFIRMED" ? "user" : null,
      },
    });
    if (updated.count !== 1) throw new CareerFactConflictError();

    const latestVersion = await tx.careerFactVersion.findFirst({
      where: { factId: id },
      orderBy: { version: "desc" },
    });
    await tx.careerFactVersion.create({
      data: {
        userId,
        factId: id,
        version: (latestVersion?.version ?? 0) + 1,
        data: jsonInput(validated),
        status: nextStatus,
        changeReason: "user-edit",
        actor: "user",
      },
    });

    return tx.careerFact.findFirst({ where: { id, deletedAt: null } });
  });
}

/** Revocation writes a new version and never cascades to resumes or expressions. */
export async function revokeCareerFact(id: string, expectedUpdatedAt?: Date) {
  const userId = await requireUserId();
  await ensureCareerProfile();
  return prisma.$transaction(async (tx) => {
    const fact = await tx.careerFact.findFirst({ where: { id, deletedAt: null } });
    if (!fact) return null;
    if (expectedUpdatedAt && fact.updatedAt.getTime() !== expectedUpdatedAt.getTime()) {
      throw new CareerFactConflictError();
    }
    if (fact.status === "REVOKED") return fact;
    const updated = await tx.careerFact.updateMany({
      where: { id, userId, ...(expectedUpdatedAt ? { updatedAt: expectedUpdatedAt } : {}) },
      data: { status: "REVOKED" },
    });
    if (updated.count !== 1) throw new CareerFactConflictError();
    const latest = await tx.careerFactVersion.findFirst({ where: { factId: id }, orderBy: { version: "desc" } });
    await tx.careerFactVersion.create({
      data: {
        userId, factId: id, version: (latest?.version ?? 0) + 1,
        data: fact.data as Prisma.InputJsonValue, status: "REVOKED",
        changeReason: "revoke", actor: "user",
      },
    });
    return tx.careerFact.findFirst({ where: { id, deletedAt: null } });
  });
}

export async function restoreCareerFactVersion(id: string, version: number) {
  const userId = await requireUserId();
  await ensureCareerProfile();
  return prisma.$transaction(async (tx) => {
    const fact = await tx.careerFact.findFirst({ where: { id, deletedAt: null } });
    const target = await tx.careerFactVersion.findFirst({ where: { factId: id, version } });
    if (!fact || !target) return null;
    const data = parseFactData(target.data);
    const latest = await tx.careerFactVersion.findFirst({ where: { factId: id }, orderBy: { version: "desc" } });
    await tx.careerFact.update({
      where: { id },
      data: {
        data: jsonInput(data), title: factTitle(data), ...factDates(data),
        identityKey: careerFactIdentity(data.kind, data),
        status: target.status === "REVOKED" ? "PENDING" : target.status,
      },
    });
    await tx.careerFactVersion.create({
      data: {
        userId, factId: id, version: (latest?.version ?? 0) + 1,
        data: jsonInput(data), status: target.status === "REVOKED" ? "PENDING" : target.status,
        changeReason: "user-edit", actor: "user",
      },
    });
    return tx.careerFact.findFirst({ where: { id, deletedAt: null } });
  });
}

export async function softDeleteCareerFact(id: string) {
  const userId = await requireUserId();
  await ensureCareerProfile();
  const updated = await prisma.careerFact.updateMany({
    where: { id, userId, deletedAt: null },
    data: { deletedAt: new Date() },
  });
  return updated.count === 1;
}

export async function listCareerEvidences() {
  await ensureCareerProfile();
  return prisma.careerEvidence.findMany({ where: { deletedAt: null }, orderBy: { createdAt: "desc" } });
}

export async function createCareerEvidence(input: {
  kind: CareerEvidenceKind; title?: string; url?: string; filePath?: string;
  description?: string; issuedAt?: string; issuer?: string; factIds?: string[];
}) {
  const userId = await requireUserId();
  const profile = await ensureCareerProfile();
  return prisma.$transaction(async (tx) => {
    const evidence = await tx.careerEvidence.create({
      data: {
        userId, profileId: profile.id, kind: input.kind, title: input.title ?? "",
        url: input.url ?? "", filePath: input.filePath ?? "",
        description: input.description ?? "", issuedAt: input.issuedAt ?? "", issuer: input.issuer ?? "",
      },
    });
    for (const factId of input.factIds ?? []) {
      const fact = await tx.careerFact.findFirst({ where: { id: factId, deletedAt: null } });
      if (fact) {
        await tx.careerFactEvidence.create({ data: { userId, factId, evidenceId: evidence.id } });
      }
    }
    return evidence;
  });
}

export async function listCareerPreferences() {
  await ensureCareerProfile();
  return prisma.careerPreference.findMany({ where: { deletedAt: null }, orderBy: [{ priority: "desc" }, { createdAt: "desc" }] });
}

export async function createCareerPreference(input: { category: string; value: string; priority?: number; status?: CareerFieldStatus; note?: string }) {
  const userId = await requireUserId();
  const profile = await ensureCareerProfile();
  const status = input.status ?? "PENDING";
  return prisma.careerPreference.create({
    data: {
      userId, profileId: profile.id, category: input.category, value: input.value,
      priority: input.priority ?? 0, status, note: input.note ?? "",
    },
  });
}

export async function listGrowthEntries() {
  await ensureCareerProfile();
  return prisma.growthEntry.findMany({ where: { deletedAt: null }, orderBy: { occurredAt: "desc" } });
}

export async function createGrowthEntry(input: {
  occurredAt: string; kind: string; title: string; content?: string;
  relatedFactId?: string; status?: CareerFieldStatus;
}) {
  const userId = await requireUserId();
  const profile = await ensureCareerProfile();
  return prisma.growthEntry.create({
    data: {
      userId, profileId: profile.id, occurredAt: input.occurredAt, kind: input.kind,
      title: input.title, content: input.content ?? "",
      relatedFactId: input.relatedFactId ?? null,
      status: input.status ?? "PENDING",
    },
  });
}

export async function getProfileOverview() {
  const profile = await ensureCareerProfile();
  const [facts, evidences, preferences, growth] = await Promise.all([
    listCareerFacts({ limit: 20 }),
    listCareerEvidences(),
    listCareerPreferences(),
    listGrowthEntries(),
  ]);
  const allFacts = await prisma.careerFact.findMany({
    where: { deletedAt: null },
    select: { id: true, status: true },
  });
  const byStatus = allFacts.reduce<Record<string, number>>((acc, fact) => {
    acc[fact.status] = (acc[fact.status] ?? 0) + 1;
    return acc;
  }, {});
  return {
    profile,
    summary: {
      totalFacts: allFacts.length,
      confirmedFacts: byStatus.CONFIRMED ?? 0,
      pendingFacts: (byStatus.PENDING ?? 0) + (byStatus.DRAFT ?? 0),
      disputedFacts: byStatus.DISPUTED ?? 0,
      revokedFacts: byStatus.REVOKED ?? 0,
    },
    facts,
    evidences,
    preferences,
    growth,
  };
}

export function newIdempotencyKey() {
  return randomUUID();
}
