"use client";

import { useEffect, useRef } from "react";

import { callLocalUpstream, readLocalAiKey } from "@/lib/ai/local-relay-client";
import type { RelayOutcome, RelayTaskSpec } from "@/lib/ai/relay-types";

const POLL_INTERVAL_MS = 400;

/**
 * Runs in the user's browser when LOCAL mode is enabled.
 * Claims pending tasks from CareerOS, calls the upstream directly with the local key,
 * and returns only the raw model output (never the key) to the server.
 */
export function RelayWorker({ enabled }: { enabled: boolean }) {
  const busy = useRef(false);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;

    async function poll() {
      if (cancelled || busy.current) return;
      busy.current = true;
      try {
        while (!cancelled) {
          const response = await fetch("/api/ai/relay/pending", { cache: "no-store" });
          if (!response.ok) break;
          const payload = (await response.json()) as { task?: RelayTaskSpec | null; userId?: string };
          if (!payload.task || !payload.userId) break;
          const task = payload.task;
          const apiKey = readLocalAiKey(payload.userId);
          const outcome: RelayOutcome = await callLocalUpstream(task, apiKey);
          await fetch("/api/ai/relay/result", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...outcome, taskId: task.taskId }),
          });
        }
      } catch {
        // Transient network error: retry on the next tick. The server task times out cleanly.
      } finally {
        busy.current = false;
      }
    }

    void poll();
    const timer = window.setInterval(() => void poll(), POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [enabled]);

  return null;
}
