import { LOCAL_AI_BRIDGE_ORIGIN, normalizeLocalBaseUrl, probeLocalAiBridge } from "./local-relay-client";

export const GATEWAY_PROTOCOLS = [
  { id: "openai-chat", label: "OpenAI 兼容", hint: "/v1/chat/completions" },
  { id: "openai-responses", label: "OpenAI Responses", hint: "/v1/responses" },
  { id: "anthropic", label: "Anthropic 兼容", hint: "/v1/messages" },
  { id: "gemini", label: "Gemini 兼容", hint: "generateContent" },
  { id: "system-one", label: "System One", hint: "内部协议" },
] as const;

export type GatewayProtocol = (typeof GATEWAY_PROTOCOLS)[number]["id"];

export type GatewayProbeResult = {
  protocol: GatewayProtocol;
  supported: boolean;
  detail: string;
  models: string[];
  modelsUrl: string;
  chatUrl: string;
};

const SUPPORTED_FOR_CALLS: GatewayProtocol = "openai-chat";

export function isSupportedGatewayProtocol(protocol: GatewayProtocol) {
  return protocol === SUPPORTED_FOR_CALLS;
}

export function gatewayProtocolLabel(protocol: GatewayProtocol) {
  return GATEWAY_PROTOCOLS.find((item) => item.id === protocol)?.label ?? protocol;
}

export function parseGatewayModels(payload: unknown): string[] {
  if (!payload || typeof payload !== "object") return [];
  const record = payload as Record<string, unknown>;
  const rows = Array.isArray(record.data)
    ? record.data
    : Array.isArray(record.models)
      ? record.models
      : [];
  const ids = rows
    .map((row) => {
      if (typeof row === "string") return row.trim();
      if (row && typeof row === "object" && "id" in row && typeof row.id === "string") return row.id.trim();
      if (row && typeof row === "object" && "name" in row && typeof row.name === "string") return row.name.trim();
      return "";
    })
    .filter(Boolean);
  return [...new Set(ids)].slice(0, 200);
}

export function gatewayModelsUrl(baseUrl: string) {
  return `${normalizeLocalBaseUrl(baseUrl)}/models`;
}

export function gatewayChatUrl(baseUrl: string) {
  return `${normalizeLocalBaseUrl(baseUrl)}/chat/completions`;
}

export function looksOpenAiCompatible(baseUrl: string) {
  try {
    const url = new URL(normalizeLocalBaseUrl(baseUrl));
    return /(?:^|\/)v1$/i.test(url.pathname.replace(/\/+$/, ""))
      || /oneapi|new-api|lite-?llm|openrouter|openai/i.test(url.hostname + url.pathname);
  } catch {
    return /\/v1(?:\/|$)/i.test(baseUrl);
  }
}

export function browserBlockedMessage(baseUrl: string) {
  const privateHint = /(?:^|\.)(?:int|intranet|internal|local)(?:\.|$)|(?:^|\.)(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/i.test(baseUrl);
  return [
    "浏览器无法完成这次探测（跨域或内网拦截）。",
    privateHint
      ? "CareerOS 网页在公网、模型网关在内网时，Chrome 会拦截公网站点访问内网（Private Network Access）。"
      : "请确认当前页面允许访问该地址（CORS）。",
    looksOpenAiCompatible(baseUrl)
      ? "这不等于协议不支持：该地址会按 OpenAI 兼容处理。请手动填写模型 ID 后直接点「测试连接」。"
      : "若这是 OneAPI / New API，请把 Base URL 填到 /v1，再手动填写模型 ID 后点「测试连接」。",
  ].join(" ");
}

export async function fetchGatewayModels(input: {
  baseUrl: string;
  apiKey: string;
  timeoutMs?: number;
}): Promise<{ models: string[]; sourceUrl: string; status: number }> {
  const sourceUrl = gatewayModelsUrl(input.baseUrl);
  try {
    const response = await requestJson(sourceUrl, {
      method: "GET",
      apiKey: input.apiKey,
      timeoutMs: input.timeoutMs ?? 12_000,
    });
    if (response.redirected) {
      throw new Error(`拉取模型时被重定向（${response.status}）。请确认 Base URL 以 /v1 结尾。`);
    }
    if (!response.ok) {
      throw new Error(response.error || `拉取模型失败：HTTP ${response.status}`);
    }
    const models = parseGatewayModels(response.json);
    if (!models.length) {
      throw new Error("上游返回了模型列表，但没有可用的模型 ID。");
    }
    return { models, sourceUrl, status: response.status };
  } catch (error) {
    if (error instanceof Error && (/无法连接|探测超时/.test(error.message) || error.name === "TypeError")) {
      throw new Error(browserBlockedMessage(input.baseUrl));
    }
    throw error;
  }
}

export async function detectGatewayProtocol(input: {
  baseUrl: string;
  apiKey: string;
}): Promise<GatewayProbeResult> {
  const modelsUrl = gatewayModelsUrl(input.baseUrl);
  const chatUrl = gatewayChatUrl(input.baseUrl);

  // Probe without Authorization first: this is a simple GET, so it avoids a CORS preflight.
  try {
    const anonymous = await requestJson(modelsUrl, {
      method: "GET",
      apiKey: "",
      timeoutMs: 12_000,
    });
    if (anonymous.redirected) {
      return {
        protocol: "openai-chat",
        supported: looksOpenAiCompatible(input.baseUrl),
        detail: `探测被重定向（HTTP ${anonymous.status}）。请确认 Base URL 以 /v1 结尾，不要填到登录页。`,
        models: [],
        modelsUrl,
        chatUrl,
      };
    }
    if (anonymous.status === 401 || anonymous.status === 403 || isOpenAiAuthError(anonymous.error)) {
      return {
        protocol: "openai-chat",
        supported: true,
        detail: `已确认 OpenAI 兼容：${modelsUrl} 返回 ${anonymous.status}（需要有效 Key）。请点「拉取模型」或直接填写模型 ID 后测试连接。`,
        models: [],
        modelsUrl,
        chatUrl,
      };
    }
    if (anonymous.ok) {
      const models = parseGatewayModels(anonymous.json);
      return {
        protocol: "openai-chat",
        supported: true,
        detail: models.length
          ? `已确认 OpenAI 兼容：${modelsUrl} 返回 ${models.length} 个模型。CareerOS 将按 /chat/completions 发请求。`
          : `已确认 OpenAI 兼容：${modelsUrl} 可访问。请填写 Key 后拉取模型。`,
        models,
        modelsUrl,
        chatUrl,
      };
    }
  } catch {
    // Fall through to a keyed fetch, then to the URL heuristic.
  }

  if (input.apiKey.trim()) {
    try {
      const listed = await fetchGatewayModels({ baseUrl: input.baseUrl, apiKey: input.apiKey, timeoutMs: 12_000 });
      return {
        protocol: "openai-chat",
        supported: true,
        detail: `已确认 OpenAI 兼容：${listed.sourceUrl} 返回 ${listed.models.length} 个模型。CareerOS 将按 /chat/completions 发请求。`,
        models: listed.models,
        modelsUrl,
        chatUrl,
      };
    } catch {
      // Browser may block credentialed requests even when an anonymous 401 would have worked.
    }
  }

  const compatible = looksOpenAiCompatible(input.baseUrl);
  return {
    protocol: "openai-chat",
    supported: compatible,
    detail: browserBlockedMessage(input.baseUrl),
    models: [],
    modelsUrl,
    chatUrl,
  };
}

function isOpenAiAuthError(message: string) {
  return /未提供令牌|incorrect api key|invalid_api_key|authentication|one_api_error|unauthorized/i.test(message);
}

async function requestJson(url: string, input: {
  method: "GET" | "POST";
  apiKey: string;
  timeoutMs: number;
  body?: unknown;
}): Promise<{ ok: boolean; status: number; json: unknown; error: string; redirected: boolean }> {
  let response: Response;
  try {
    const viaBridge = await probeLocalAiBridge();
    let target = url;
    const headers: Record<string, string> = {
      Accept: "application/json",
      ...(input.body ? { "Content-Type": "application/json" } : {}),
      ...(input.apiKey.trim() ? { Authorization: `Bearer ${input.apiKey}` } : {}),
    };
    if (viaBridge) {
      const parsed = new URL(url);
      target = `${LOCAL_AI_BRIDGE_ORIGIN}${parsed.pathname}${parsed.search}`;
      headers["X-CareerOS-Upstream"] = `${parsed.origin}${parsed.pathname.replace(/\/(?:models|chat\/completions)$/, "") || ""}`.replace(/\/+$/, "") || parsed.origin;
    }
    response = await fetch(target, {
      method: input.method,
      headers,
      body: input.body ? JSON.stringify(input.body) : undefined,
      redirect: "follow",
      signal: AbortSignal.timeout(input.timeoutMs),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "TimeoutError") {
      throw new Error("探测超时，请确认当前网络能访问该 Base URL。");
    }
    throw new Error("无法连接上游。");
  }

  if (response.status >= 300 && response.status < 400) {
    return { ok: false, status: response.status, json: null, error: `HTTP ${response.status} 重定向`, redirected: true };
  }

  const raw = await response.text();
  let json: unknown = null;
  try {
    json = raw ? JSON.parse(raw) : null;
  } catch {
    json = null;
  }
  const error = extractError(json) || raw.slice(0, 180);
  return { ok: response.ok, status: response.status, json, error, redirected: false };
}

function extractError(parsed: unknown): string {
  if (!parsed || typeof parsed !== "object") return "";
  const record = parsed as Record<string, unknown>;
  const error = record.error;
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    return error.message;
  }
  return typeof record.message === "string" ? record.message : "";
}
