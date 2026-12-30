import { randomUUID } from "node:crypto";

import { database, prisma } from "@/lib/db";
import { runWithAiJobContext } from "./job-context";
import { decryptLocalSecret, encryptLocalSecret } from "./secrets";

/** Background jobs may run far longer than an HTTP request or a Cloudflare 100s edge timeout. */
export const AI_JOB_TIMEOUT_MS = 600_000;
/** Finished jobs stay readable for a day, then get swept. */
export const AI_JOB_RETENTION_MS = 24 * 60 * 60 * 1_000;

export type AiJobKind = "resume-analyze" | "resume-optimize";

export type AiJobPayloads = {
  "resume-analyze": { resume: unknown; locale?: "zh-CN" | "en" };
  "resume-optimize": {
    resume: unknown;
    diagnosis?: unknown;
    selectedIssueIds?: string[];
    additionalDirection?: string;
    locale?: "zh-CN" | "en";
  };
};

export type AiJobResult =
  | { kind: "resume-analyze"; diagnosis: unknown; message?: string; reviewId?: string }
  | { kind: "resume-optimize"; draft: unknown; optimization?: unknown; message?: string };

export type AiJobView = {
  id: string;
  kind: AiJobKind;
  status: "PENDING" | "RUNNING" | "SUCCEEDED" | "FAILED";
  message: string;
  result: AiJobResult | null;
  createdAt: string;
  finishedAt: string | null;
};

export type AiJobExecutor = (payload: AiJobPayloads[AiJobKind]) => Promise<AiJobResult>;

/**
 * SQLite is the queue: no extra broker, and jobs survive a page refresh or a restart.
 * Prompts and results contain resume text, so both are AES-256-GCM encrypted at rest.
 */
export async function createAiJob<K extends AiJobKind>(input: {
  userId: string;
  kind: K;
  payload: AiJobPayloads[K];
}): Promise<{ id: string }> {
  await sweepExpiredJobs();
  const job = await prisma.aiJob.create({
    data: {
      id: randomUUID(),
      userId: input.userId,
      kind: input.kind,
      status: "PENDING",
      payload: encryptLocalSecret(JSON.stringify(input.payload)),
      expiresAt: new Date(Date.now() + AI_JOB_RETENTION_MS),
    },
    select: { id: true },
  });
  return job;
}

export function startAiJob(id: string, userId: string, run: AiJobExecutor): void {
  // Fire and forget on purpose: the client already has the job id and polls for the outcome.
  void runAiJob(id, userId, run);
}

async function runAiJob(id: string, userId: string, run: AiJobExecutor): Promise<void> {
  try {
    const job = await prisma.aiJob.findFirst({ where: { id, userId } });
    if (!job) return;
    const payloadText = decryptLocalSecret(job.payload);
    if (!payloadText) throw new Error("任务内容已损坏或无法解密，请重新提交。");

    const claimed = await prisma.aiJob.updateMany({
      where: { id, userId, status: "PENDING" },
      data: { status: "RUNNING", startedAt: new Date() },
    });
    if (claimed.count === 0) return;

    const result = await runWithAiJobContext({ userId, timeoutMs: AI_JOB_TIMEOUT_MS }, () =>
      run(JSON.parse(payloadText) as AiJobPayloads[AiJobKind]),
    );

    await prisma.aiJob.updateMany({
      where: { id, userId },
      data: {
        status: "SUCCEEDED",
        result: encryptLocalSecret(JSON.stringify(result)),
        payload: "",
        error: "",
        finishedAt: new Date(),
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "AI 任务执行失败。";
    await prisma.aiJob.updateMany({
      where: { id, userId },
      data: {
        status: "FAILED",
        error: message.slice(0, 500),
        payload: "",
        finishedAt: new Date(),
      },
    }).catch(() => {
      // The job row may already be gone; nothing left to report.
    });
  }
}

export async function readAiJob(id: string, userId: string): Promise<AiJobView | null> {
  const job = await prisma.aiJob.findFirst({ where: { id, userId } });
  if (!job) return null;

  let result: AiJobResult | null = null;
  if (job.status === "SUCCEEDED" && job.result) {
    const text = decryptLocalSecret(job.result);
    if (text) {
      try {
        result = JSON.parse(text) as AiJobResult;
      } catch {
        result = null;
      }
    }
  }

  return {
    id: job.id,
    kind: job.kind as AiJobKind,
    status: job.status,
    message: job.status === "FAILED"
      ? job.error || "AI 任务执行失败。"
      : job.status === "SUCCEEDED"
        ? "AI 任务已完成。"
        : job.status === "RUNNING"
          ? "AI 正在生成中…"
          : "AI 任务排队中…",
    result,
    createdAt: job.createdAt.toISOString(),
    finishedAt: job.finishedAt?.toISOString() ?? null,
  };
}

export async function sweepExpiredJobs(): Promise<void> {
  // Uses the unextended client: expiry cleanup is a system task and must not be
  // narrowed to whichever user happens to trigger it.
  await database.aiJob.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => {
    // Sweeping is best-effort; never block job creation on it.
  });
}
