import { z } from "zod";

import { parseJsonRequest } from "@/lib/api-request";
import { requireUserId } from "@/lib/auth/current-user";
import { createAiJob, startAiJob, type AiJobExecutor, type AiJobPayloads } from "@/lib/ai/job-queue";
import { saveAiReview } from "@/lib/ai/review-history";
import { analyzeResumeWithAI, optimizeResumeWithAI } from "@/lib/ai-service";
import { resumeDiagnosisSchema, type ResumeDiagnosis } from "@/lib/ai/resume-diagnosis";
import { resumeContentInputSchema } from "@/lib/resume-content";
import type { ResumeContent } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const analyzeSchema = z.object({
  kind: z.literal("resume-analyze"),
  resume: resumeContentInputSchema,
  locale: z.enum(["zh-CN", "en"]).optional(),
});

const optimizeSchema = z.object({
  kind: z.literal("resume-optimize"),
  resume: resumeContentInputSchema,
  diagnosis: resumeDiagnosisSchema.optional(),
  selectedIssueIds: z.array(z.string().trim().min(1).max(80)).max(12).optional(),
  additionalDirection: z.string().trim().max(1_000).optional(),
  locale: z.enum(["zh-CN", "en"]).optional(),
});

const schema = z.discriminatedUnion("kind", [analyzeSchema, optimizeSchema]);

/**
 * Returns immediately with a job id. The model call keeps running in the background,
 * so no HTTP request, Cloudflare edge timeout, or open browser tab can cut it short.
 */
export async function POST(request: Request) {
  const parsed = await parseJsonRequest(request, schema);
  if (!parsed.success) return parsed.response;

  const userId = await requireUserId();
  const { kind, ...payload } = parsed.data;
  const job = await createAiJob({ userId, kind, payload });
  startAiJob(job.id, userId, executors[kind]);
  return Response.json({ jobId: job.id, status: "PENDING" }, { status: 202 });
}

const executors: Record<"resume-analyze" | "resume-optimize", AiJobExecutor> = {
  "resume-analyze": async (payload) => {
    const input = payload as AiJobPayloads["resume-analyze"];
    const result = await analyzeResumeWithAI({
      resume: input.resume as ResumeContent,
      locale: input.locale,
    });
    if (result.source !== "ai") throw new Error(result.message);
    // Persist to history here, not in the client: the user may close the dialog or
    // refresh before the result arrives, and history must survive job cleanup.
    const userId = await requireUserId();
    const review = await saveAiReview({
      userId,
      kind: "resume-analyze",
      diagnosis: result.data,
      source: input.resume,
    });
    return { kind: "resume-analyze", diagnosis: result.data, message: result.message, reviewId: review.id };
  },
  "resume-optimize": async (payload) => {
    const input = payload as AiJobPayloads["resume-optimize"];
    const result = await optimizeResumeWithAI({
      resume: input.resume as ResumeContent,
      diagnosis: input.diagnosis as ResumeDiagnosis | undefined,
      selectedIssueIds: input.selectedIssueIds,
      additionalDirection: input.additionalDirection,
      locale: input.locale,
    });
    if (result.source !== "ai") throw new Error(result.message);
    return {
      kind: "resume-optimize",
      draft: result.data,
      optimization: result.meta,
      message: result.message,
    };
  },
};
