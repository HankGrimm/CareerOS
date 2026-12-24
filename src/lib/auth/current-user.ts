import { headers } from "next/headers";

import { USER_HEADER } from "@/lib/auth/session";

/**
 * Read the authenticated user id injected by src/proxy.ts.
 * Returns null outside a request scope (e.g. unit tests / CLI scripts).
 */
export async function getCurrentUserId(): Promise<string | null> {
  try {
    const requestHeaders = await headers();
    return requestHeaders.get(USER_HEADER) || null;
  } catch {
    return null;
  }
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
