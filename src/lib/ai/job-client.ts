import { isRequestTimeoutError } from "@/lib/read-json-response";

const POLL_INTERVAL_MS = 2_000;
/** Longer than the server-side job budget, so the client never gives up first. */
const CLIENT_TIMEOUT_MS = 15 * 60 * 1_000;

export type AiJobView = {
  id: string;
  kind: "resume-analyze" | "resume-optimize";
  status: "PENDING" | "RUNNING" | "SUCCEEDED" | "FAILED";
  message: string;
  result: Record<string, unknown> | null;
};

export type AiJobProgress = (message: string) => void;

/**
 * Submit an AI task and wait for the background result.
 * The submit call returns immediately, so no HTTP request stays open long enough
 * to hit a browser, proxy, or Cloudflare timeout; the model call keeps running
 * server-side and the job survives a page refresh.
 */
export async function runAiJob(
  payload: Record<string, unknown>,
  onProgress?: AiJobProgress,
): Promise<Record<string, unknown>> {
  const submit = await fetch("/api/ai/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30_000),
  });
  const submitText = await submit.text();
  type SubmitPayload = { jobId?: string; message?: string; error?: string };
  let submitted: SubmitPayload | null = null;
  try {
    submitted = JSON.parse(submitText) as SubmitPayload;
  } catch {
    // Non-JSON (e.g. a gateway HTML error page) falls through to the status check below.
  }
  if (!submit.ok || !submitted?.jobId) {
    throw new Error(submitted?.message || submitted?.error || "AI 任务提交失败，请稍后重试。");
  }

  const jobId = submitted.jobId;
  const deadline = Date.now() + CLIENT_TIMEOUT_MS;

  while (Date.now() < deadline) {
    await new Promise((resolve) => window.setTimeout(resolve, POLL_INTERVAL_MS));
    let view: AiJobView;
    try {
      const response = await fetch(`/api/ai/jobs/${jobId}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        const text = await response.text();
        throw new Error(text.trim() && !text.trim().startsWith("<") ? text.trim().slice(0, 200) : "AI 任务状态查询失败。");
      }
      view = (await response.json()) as AiJobView;
    } catch (error) {
      // A transient poll failure must not kill a job that is still running.
      if (isRequestTimeoutError(error)) continue;
      throw error;
    }

    if (view.status === "FAILED") throw new Error(view.message || "AI 任务执行失败。");
    if (view.status === "SUCCEEDED") {
      if (!view.result) throw new Error("AI 任务没有返回结果，请重新提交。");
      return view.result;
    }
    onProgress?.(view.message);
  }

  throw new Error("AI 任务仍在后台生成，请稍后回到页面查看结果。");
}
