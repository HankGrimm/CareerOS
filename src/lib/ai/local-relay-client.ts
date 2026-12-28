import type { RelayOutcome, RelayTaskSpec } from "./relay-types";

const STORAGE_PREFIX = "lujie-careerkit:local-ai:v1:";

export type LocalAiConfig = {
  apiKey: string;
  providerId: string;
  model: string;
  baseUrl: string;
};

export function localAiStorageKey(userId: string) {
  return `${STORAGE_PREFIX}${userId || "default"}`;
}

export function readLocalAiKey(userId: string): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(localAiStorageKey(userId)) ?? "";
  } catch {
    return "";
  }
}

export function saveLocalAiKey(userId: string, apiKey: string) {
  if (typeof window === "undefined") return;
  try {
    const key = apiKey.trim();
    if (key) window.localStorage.setItem(localAiStorageKey(userId), key);
    else window.localStorage.removeItem(localAiStorageKey(userId));
  } catch {
    // Storage disabled (private mode / blocked cookies).
  }
}

export function clearLocalAiKey(userId: string) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(localAiStorageKey(userId));
  } catch {
    // Storage disabled.
  }
}

export function previewLocalAiKey(userId: string): string {
  const key = readLocalAiKey(userId);
  if (!key) return "";
  return `${key.slice(0, 6)}••••${key.slice(-4)}`;
}

/** OpenAI-compatible gateways usually expose /v1; normalize a bare origin so /v1 is not lost. */
export function normalizeLocalBaseUrl(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.pathname === "" || parsed.pathname === "/") return `${trimmed}/v1`;
  } catch {
    // Leave invalid URLs to fail with a clear fetch error.
  }
  return trimmed;
}

/** Called only from the browser; the API key goes straight to the upstream, never to our server. */
export async function callLocalUpstream(task: RelayTaskSpec, apiKey: string): Promise<RelayOutcome> {
  if (!apiKey.trim()) {
    return { ok: false, error: "请先在设置中填写本机 API Key（只保存在当前浏览器）。" };
  }

  const baseUrl = normalizeLocalBaseUrl(task.baseUrl);
  const url = `${baseUrl}/chat/completions`;
  const userContent: unknown = task.images?.length
    ? [
        { type: "text", text: task.prompt },
        ...task.images.map((image) => ({
          type: "image_url",
          image_url: { url: `data:${image.mimeType};base64,${image.base64}` },
        })),
      ]
    : task.prompt;

  const body: Record<string, unknown> = {
    model: task.model,
    messages: [
      { role: "system", content: task.system },
      { role: "user", content: userContent },
    ],
    stream: false,
    ...(task.temperature === undefined ? {} : { temperature: task.temperature }),
    ...(task.topP === undefined ? {} : { top_p: task.topP }),
    ...(task.maxOutputTokens === undefined ? {} : { max_tokens: task.maxOutputTokens }),
    ...task.extraBody,
  };

  const timeoutMs = Math.max(1_000, task.timeoutMs - 2_000);
  const payload = JSON.stringify(body);

  try {
    let response: Response;
    try {
      response = await postChatCompletions(url, {
        apiKey,
        payload,
        timeoutMs,
        simple: false,
      });
    } catch (error) {
      if (!isBrowserNetworkBlock(error)) throw error;
      // GET /v1/models can succeed as a simple request while POST + Authorization is
      // preflighted and blocked by Chrome Private Network Access. Retry without
      // custom headers so the browser treats it like the protocol probe.
      response = await postChatCompletions(url, {
        apiKey,
        payload,
        timeoutMs,
        simple: true,
      });
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location") ?? "";
      return {
        ok: false,
        error: `上游返回 ${response.status} 重定向（${location.slice(0, 140)}）。通常是因为 Base URL 缺少 /v1，或被内网登录页拦截；请确认 Base URL 以 /v1 结尾。`,
      };
    }

    const raw = await response.text();
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // Keep raw snippet for diagnostics.
    }

    if (!response.ok) {
      const message = extractUpstreamError(parsed) || raw.slice(0, 240) || `HTTP ${response.status}`;
      return { ok: false, error: `上游返回 ${response.status}：${message}` };
    }

    const text = extractResponseText(parsed);
    if (!text) {
      return { ok: false, error: "上游返回内容为空，请检查模型名称或服务商。 " };
    }
    return { ok: true, text };
  } catch (error) {
    if (error instanceof DOMException && error.name === "TimeoutError") {
      return { ok: false, error: "本机 AI 请求超时，请稍后重试或换一个更快的模型。" };
    }
    return { ok: false, error: localChatBlockedMessage(task.baseUrl) };
  }
}

function postChatCompletions(url: string, input: {
  apiKey: string;
  payload: string;
  timeoutMs: number;
  simple: boolean;
}) {
  const target = input.simple ? `${url}?key=${encodeURIComponent(input.apiKey)}` : url;
  return fetch(target, {
    method: "POST",
    headers: input.simple
      ? { "Content-Type": "text/plain" }
      : {
          "Content-Type": "application/json",
          Authorization: `Bearer ${input.apiKey}`,
        },
    body: input.payload,
    redirect: "manual",
    signal: AbortSignal.timeout(input.timeoutMs),
  });
}

function isBrowserNetworkBlock(error: unknown) {
  if (error instanceof DOMException && error.name === "TimeoutError") return false;
  return error instanceof TypeError || (error instanceof DOMException && error.name === "NetworkError");
}

export function localChatBlockedMessage(baseUrl: string) {
  const intranet = /(?:^|\.)(?:int|intranet|internal)(?:\.|$)/i.test(baseUrl);
  return [
    "检测协议能列出模型，是因为浏览器只发了不带密钥的 GET /v1/models。",
    "测试连接要发带密钥的 POST /chat/completions，Chrome 会先做跨域预检；从公网页面访问内网网关时，这项预检常被 Private Network Access 拦截。",
    intranet
      ? "已自动用不触发预检的方式重试仍失败。请在内网打开 CareerOS，或把页面部署到与网关同一内网域名下。"
      : "请确认上游允许浏览器跨域 POST（CORS 预检需允许 Authorization 与 Content-Type）。",
  ].join("");
}

function extractUpstreamError(parsed: unknown): string {
  if (!parsed || typeof parsed !== "object") return "";
  const record = parsed as Record<string, unknown>;
  const error = record.error;
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    return error.message;
  }
  return typeof record.message === "string" ? record.message : "";
}

function extractResponseText(parsed: unknown): string {
  if (!parsed || typeof parsed !== "object") return "";
  const choices = (parsed as Record<string, unknown>).choices;
  if (!Array.isArray(choices)) return "";
  const content = (choices[0] as { message?: { content?: unknown } } | undefined)?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && "text" in part && typeof part.text === "string") return part.text;
        return "";
      })
      .join("");
  }
  return "";
}
