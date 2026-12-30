import { headers } from "next/headers";

import { getAiJobContext } from "@/lib/ai/job-context";
import { USER_HEADER } from "@/lib/auth/session";

/**
 * Read the authenticated user id injected by src/proxy.ts.
 * Returns null outside a request scope (e.g. unit tests / CLI scripts).
 */
export async function getCurrentUserId(): Promise<string | null> {
  try {
    const requestHeaders = await headers();
    const userId = requestHeaders.get(USER_HEADER);
    if (userId) return userId;
  } catch {
    // Outside a request scope (unit tests / background job runners).
  }
  // Background AI jobs outlive their HTTP request. Their owner comes from the
  // explicit job context, never from a client-supplied header.
  const jobContext = getAiJobContext();
  if (jobContext?.userId) return jobContext.userId;
  // Deterministic owner for vitest so repository tests exercise the same isolation
  // path as production. Never active in production or development runtimes.
  if (process.env.NODE_ENV === "test") return "test-user";
  return null;
}

export class AuthRequiredError extends Error {
  constructor(message = "请先登录。") {
    super(message);
    this.name = "AuthRequiredError";
  }
}

export async function requireUserId(): Promise<string> {
  const userId = await getCurrentUserId();
  if (!userId) throw new AuthRequiredError();
  return userId;
}
