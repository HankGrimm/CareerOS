import { prisma } from "@/lib/db";
import { decryptLocalSecret, encryptLocalSecret } from "./secrets";

/** Reviews are user-facing history, so keep a bounded list rather than everything forever. */
const MAX_REVIEWS_PER_USER = 30;

export type AiReviewKind = "resume-analyze";

export type AiReviewRecord = {
  id: string;
  kind: AiReviewKind;
  diagnosis: unknown;
  issueCount: number;
  createdAt: string;
};

export type AiReviewSummary = Omit<AiReviewRecord, "diagnosis"> & { summary: string };

/** Called by the job runner once a diagnosis succeeds, so history survives job cleanup. */
export async function saveAiReview(input: {
  userId: string;
  kind: AiReviewKind;
  diagnosis: unknown;
  source?: unknown;
}): Promise<AiReviewSummary> {
  const issueCount = countIssues(input.diagnosis);
  const row = await prisma.aiReview.create({
    data: {
      userId: input.userId,
      kind: input.kind,
      result: encryptLocalSecret(JSON.stringify(input.diagnosis)),
      source: input.source === undefined ? "" : encryptLocalSecret(JSON.stringify(input.source)),
      issueCount,
    },
  });
  await trimAiReviews(input.userId);
  return toSummary(row.id, input.kind, input.diagnosis, issueCount, row.createdAt);
}

export async function listAiReviews(userId: string, limit = MAX_REVIEWS_PER_USER): Promise<AiReviewSummary[]> {
  const rows = await prisma.aiReview.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: Math.max(1, Math.min(limit, MAX_REVIEWS_PER_USER)),
  });
  return rows.flatMap((row) => {
    const text = decryptLocalSecret(row.result);
    if (!text) return [];
    try {
      const diagnosis = JSON.parse(text) as unknown;
      return [toSummary(row.id, row.kind, diagnosis, row.issueCount, row.createdAt)];
    } catch {
      return [];
    }
  });
}

export async function readAiReview(id: string, userId: string): Promise<AiReviewRecord | null> {
  const row = await prisma.aiReview.findFirst({ where: { id, userId } });
  if (!row) return null;
  const text = decryptLocalSecret(row.result);
  if (!text) return null;
  try {
    return {
      id: row.id,
      kind: row.kind as AiReviewKind,
      diagnosis: JSON.parse(text) as unknown,
      issueCount: row.issueCount,
      createdAt: row.createdAt.toISOString(),
    };
  } catch {
    return null;
  }
}

async function trimAiReviews(userId: string): Promise<void> {
  const stale = await prisma.aiReview.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    skip: MAX_REVIEWS_PER_USER,
    select: { id: true },
  });
  if (!stale.length) return;
  await prisma.aiReview.deleteMany({ where: { id: { in: stale.map((row) => row.id) } } });
}

function toSummary(
  id: string,
  kind: string,
  diagnosis: unknown,
  issueCount: number,
  createdAt: Date,
): AiReviewSummary {
  const summary = diagnosis && typeof diagnosis === "object" && "summary" in diagnosis
    ? String((diagnosis as { summary?: unknown }).summary ?? "")
    : "";
  return {
    id,
    kind: kind as AiReviewKind,
    issueCount,
    summary: summary.slice(0, 200),
    createdAt: createdAt.toISOString(),
  };
}

function countIssues(diagnosis: unknown): number {
  if (!diagnosis || typeof diagnosis !== "object") return 0;
  const issues = (diagnosis as { issues?: unknown }).issues;
  return Array.isArray(issues) ? issues.length : 0;
}
