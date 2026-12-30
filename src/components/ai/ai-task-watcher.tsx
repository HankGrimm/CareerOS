"use client";

import { useEffect, useRef } from "react";

import {
  forgetActiveJob,
  readActiveJobId,
  rememberActiveJob,
  useAiTaskStore,
  type AiReviewSummary,
  type AiTaskKind,
} from "@/stores/ai-task-store";
import { isRequestTimeoutError } from "@/lib/read-json-response";

const POLL_INTERVAL_MS = 2_500;
/** Longer than the server-side job budget, so the client never gives up first. */
const CLIENT_TIMEOUT_MS = 20 * 60 * 1_000;

type JobView = {
  id: string;
  kind: AiTaskKind;
  status: "PENDING" | "RUNNING" | "SUCCEEDED" | "FAILED";
  message: string;
  result: { reviewId?: string } | null;
};

/**
 * Submits an AI job and returns its id immediately. The result is picked up by
 * AiTaskWatcher, which outlives the dialog the task was started from.
 */
export async function submitAiJob(payload: Record<string, unknown>): Promise<string> {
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
    // A gateway HTML error page falls through to the status check below.
  }
  if (!submit.ok || !submitted?.jobId) {
    throw new Error(submitted?.message || submitted?.error || "AI 任务提交失败，请稍后重试。");
  }

  rememberActiveJob(submitted.jobId);
  useAiTaskStore.getState().setTask({
    id: submitted.jobId,
    kind: payload.kind as AiTaskKind,
    status: "PENDING",
    message: "AI 任务已提交，可关闭此窗口，生成完成后会在顶部通知。",
    error: "",
  });
  return submitted.jobId;
}

/**
 * Watches the active job from the app shell. Mounted once, so closing the
 * diagnosis dialog, navigating, or a page refresh never abandons a running task.
 */
export function AiTaskWatcher() {
  const jobId = useAiTaskStore((state) => state.task?.id ?? null);
  const startedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!jobId || startedRef.current === jobId) return;
    startedRef.current = jobId;

    const controller = new AbortController();
    const deadline = Date.now() + CLIENT_TIMEOUT_MS;

    async function poll() {
      const store = useAiTaskStore.getState();
      while (Date.now() < deadline && !controller.signal.aborted) {
        await new Promise((resolve) => window.setTimeout(resolve, POLL_INTERVAL_MS));
        if (controller.signal.aborted) return;

        let view: JobView;
        try {
          const response = await fetch(`/api/ai/jobs/${jobId}`, {
            cache: "no-store",
            signal: AbortSignal.timeout(15_000),
          });
          if (!response.ok) {
            const text = await response.text();
            if (response.status === 404) throw new Error("任务不存在或已过期，请重新发起。");
            throw new Error(text.trim() && !text.trim().startsWith("<") ? text.trim().slice(0, 200) : "AI 任务状态查询失败。");
          }
          view = (await response.json()) as JobView;
        } catch (error) {
          // A transient poll failure must not kill a job that is still running.
          if (isRequestTimeoutError(error)) continue;
          if (controller.signal.aborted) return;
          store.patchTask({ status: "FAILED", error: error instanceof Error ? error.message : "AI 任务状态查询失败。" });
          forgetActiveJob();
          return;
        }

        if (view.status === "FAILED") {
          store.patchTask({ status: "FAILED", message: view.message, error: view.message || "AI 任务执行失败。" });
          forgetActiveJob();
          return;
        }
        if (view.status === "SUCCEEDED") {
          forgetActiveJob();
          store.patchTask({ status: "SUCCEEDED", message: view.message });
          store.setUnreadReviewId(view.result?.reviewId ?? null);
          await refreshAiReviews();
          return;
        }
        store.patchTask({ status: view.status, message: view.message });
      }

      if (!controller.signal.aborted) {
        store.patchTask({ status: "FAILED", error: "AI 仍在后台生成，请稍后刷新页面查看历史评价。" });
      }
    }

    void poll();
    return () => controller.abort();
  }, [jobId]);

  // Re-attach to a job that was still running when the page was last closed or refreshed.
  useEffect(() => {
    const remembered = readActiveJobId();
    if (!remembered || useAiTaskStore.getState().task) return;
    useAiTaskStore.getState().setTask({
      id: remembered,
      kind: "resume-analyze",
      status: "RUNNING",
      message: "AI 正在后台生成中…",
      error: "",
    });
  }, []);

  return null;
}

export async function refreshAiReviews(): Promise<AiReviewSummary[]> {  try {
    const response = await fetch("/api/ai/reviews", { cache: "no-store" });
    if (!response.ok) return useAiTaskStore.getState().reviews;
    const payload = (await response.json()) as { reviews?: AiReviewSummary[] };
    const reviews = payload.reviews ?? [];
    useAiTaskStore.getState().setReviews(reviews);
    return reviews;
  } catch {
    return useAiTaskStore.getState().reviews;
  }
}

export async function readAiReviewDetail(id: string): Promise<unknown> {
  const response = await fetch(`/api/ai/reviews/${id}`, { cache: "no-store" });
  if (!response.ok) throw new Error("评价不存在或已过期。");
  const payload = (await response.json()) as { diagnosis?: unknown };
  return payload.diagnosis;
}
