import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Background AI jobs run after the HTTP response has been sent, so there are no
 * request headers left to read the user from. Instead of threading an owner id
 * through every AI helper, the job runner publishes the owner here and the
 * regular isolation / relay code keeps working unchanged.
 */
export type AiJobContext = {
  userId: string;
  /** Relay / model timeout budget for this job. Longer than an HTTP request may last. */
  timeoutMs?: number;
};

const storage = new AsyncLocalStorage<AiJobContext>();

export function runWithAiJobContext<T>(context: AiJobContext, run: () => T): T {
  return storage.run(context, run);
}

export function getAiJobContext(): AiJobContext | null {
  return storage.getStore() ?? null;
}
