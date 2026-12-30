import { randomUUID } from "node:crypto";

import { AuthRequiredError, getCurrentUserId } from "@/lib/auth/current-user";
import { getAiJobContext } from "./job-context";
import type { RelayImage, RelayOutcome, RelayTaskSpec } from "./relay-types";

export const RELAY_TIMEOUT_MS = 150_000;
const MAX_CONCURRENT_TASKS_PER_USER = 3;

export type { RelayImage, RelayOutcome, RelayTaskSpec };

type StoredTask = RelayTaskSpec & {
  userId: string;
  status: "PENDING" | "CLAIMED";
  resolve: (outcome: RelayOutcome) => void;
  timer: ReturnType<typeof setTimeout>;
};

type RelayStoreGlobal = {
  __careerOsRelayTasks?: Map<string, StoredTask>;
};

// In-memory on purpose: prompts may contain resume text, so never persist them to disk.
const store = ((globalThis as RelayStoreGlobal).__careerOsRelayTasks ??= new Map<string, StoredTask>());

export async function createRelayTask(
  input: Omit<RelayTaskSpec, "taskId" | "timeoutMs" | "createdAt"> & {
    /** Set by background job runners, which have no request scope to read headers from. */
    userId?: string;
    timeoutMs?: number;
  },
): Promise<{ taskId: string; promise: Promise<RelayOutcome> }> {
  const userId = input.userId ?? (await getCurrentUserId());
  if (!userId) throw new AuthRequiredError();

  const timeoutMs = input.timeoutMs ?? getAiJobContext()?.timeoutMs ?? RELAY_TIMEOUT_MS;
  const active = [...store.values()].filter((task) => task.userId === userId);
  if (active.length >= MAX_CONCURRENT_TASKS_PER_USER) {
    throw new Error("本机 AI 并发任务过多，请稍后再试。");
  }

  const taskId = randomUUID();
  let resolve!: (outcome: RelayOutcome) => void;
  const promise = new Promise<RelayOutcome>((done) => {
    resolve = done;
  });

  const timer = setTimeout(() => {
    if (!store.delete(taskId)) return;
    resolve({ ok: false, error: "本机 AI 未响应，请确认浏览器页面保持打开、已配置本机密钥且内网可达。" });
  }, timeoutMs);
  timer.unref?.();

  const { userId: _owner, timeoutMs: _timeout, ...spec } = input;
  store.set(taskId, {
    ...spec,
    taskId,
    userId,
    status: "PENDING",
    timeoutMs,
    createdAt: new Date().toISOString(),
    resolve,
    timer,
  });

  return { taskId, promise };
}

export async function claimRelayTask(userId: string): Promise<RelayTaskSpec | null> {
  const task = [...store.values()].find((item) => item.userId === userId && item.status === "PENDING");
  if (!task) return null;
  task.status = "CLAIMED";
  return toPublicSpec(task);
}

export function completeRelayTask(taskId: string, userId: string, outcome: RelayOutcome): boolean {
  const task = store.get(taskId);
  if (!task || task.userId !== userId) return false;
  clearTimeout(task.timer);
  store.delete(taskId);
  task.resolve(outcome);
  return true;
}

export function toPublicSpec(task: StoredTask): RelayTaskSpec {
  return {
    taskId: task.taskId,
    providerId: task.providerId,
    model: task.model,
    baseUrl: task.baseUrl,
    system: task.system,
    prompt: task.prompt,
    schemaDescription: task.schemaDescription,
    images: task.images,
    temperature: task.temperature,
    topP: task.topP,
    maxOutputTokens: task.maxOutputTokens,
    extraBody: task.extraBody,
    timeoutMs: task.timeoutMs,
    createdAt: task.createdAt,
  };
}

/** Test helper: clear all in-flight relay tasks. */
export function clearRelayTasksForTests() {
  for (const task of store.values()) {
    clearTimeout(task.timer);
    task.resolve({ ok: false, error: "任务已取消。" });
  }
  store.clear();
}
