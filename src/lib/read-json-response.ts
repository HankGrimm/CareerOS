const GATEWAY_TIMEOUT_STATUSES = new Set([502, 504, 524]);

export function isRequestTimeoutError(error: unknown) {
  if (!(error instanceof Error)) return false;
  if (error.name === "TimeoutError" || error.name === "AbortError") return true;
  return /signal timed out|the operation was aborted|aborted due to timeout/i.test(error.message);
}

export function timeoutErrorMessage(fallback = "请求超时，模型还在生成。请保持本机桥接窗口打开后重试，或先少选几项再优化。") {
  return fallback;
}

export function unexpectedHttpMessage(status: number, fallback: string, timeoutMessage?: string) {
  if (GATEWAY_TIMEOUT_STATUSES.has(status)) {
    return timeoutMessage ?? "请求超时，网关没有等到结果。请稍后重试。";
  }
  return fallback;
}

export async function parseJsonBody(response: Response) {
  const text = await response.text();
  const trimmed = text.trim();
  if (!trimmed || trimmed.startsWith("<") || /<!doctype html/i.test(trimmed)) {
    return { html: true as const, payload: null };
  }
  try {
    return { html: false as const, payload: JSON.parse(trimmed) as unknown };
  } catch {
    return { html: true as const, payload: null };
  }
}

export async function readJsonResponse<T>(
  response: Response,
  messages: { fallback: string; timeout?: string },
): Promise<T> {
  const parsed = await parseJsonBody(response);
  if (parsed.html) {
    throw new Error(unexpectedHttpMessage(response.status, messages.fallback, messages.timeout));
  }
  if (!response.ok) {
    throw new Error(readErrorMessage(parsed.payload) || unexpectedHttpMessage(response.status, messages.fallback, messages.timeout));
  }
  return parsed.payload as T;
}

export function readErrorMessage(payload: unknown) {
  if (!payload || typeof payload !== "object") return "";
  const record = payload as { message?: unknown; error?: unknown };
  if (typeof record.message === "string" && record.message.trim()) return record.message.trim();
  if (typeof record.error === "string" && record.error.trim()) return record.error.trim();
  return "";
}
