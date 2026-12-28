import { normalizeLocalBaseUrl } from "./local-relay-client";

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

export async function fetchGatewayModels(input: {
  baseUrl: string;
  apiKey: string;
  timeoutMs?: number;
}): Promise<{ models: string[]; sourceUrl: string; status: number }> {
  const sourceUrl = gatewayModelsUrl(input.baseUrl);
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
}

export async function detectGatewayProtocol(input: {
  baseUrl: string;
  apiKey: string;
}): Promise<GatewayProbeResult> {
  const modelsUrl = gatewayModelsUrl(input.baseUrl);
  const chatUrl = gatewayChatUrl(input.baseUrl);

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
  } catch (error) {
    const message = error instanceof Error ? error.message : "探测失败。";
    const openaiHint = /HTTP 401|未提供令牌|incorrect api key|invalid_api_key|authentication/i.test(message);
    if (openaiHint) {
      return {
        protocol: "openai-chat",
        supported: true,
        detail: `检测到 OpenAI 兼容网关（${modelsUrl} 需要有效 Key）。请核对 API Key 后再拉取模型。`,
        models: [],
        modelsUrl,
        chatUrl,
      };
    }
    return {
      protocol: "openai-chat",
      supported: false,
      detail: `${message} CareerOS 目前只支持 OpenAI 兼容（/v1/chat/completions）。OpenAI Responses / Anthropic / Gemini 原生协议还不能用来发请求；OneAPI 这类中转请选「OpenAI 兼容」。`,
      models: [],
      modelsUrl,
      chatUrl,
    };
  }
}

async function requestJson(url: string, input: {
  method: "GET" | "POST";
  apiKey: string;
  timeoutMs: number;
  body?: unknown;
}): Promise<{ ok: boolean; status: number; json: unknown; error: string; redirected: boolean }> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: input.method,
      headers: {
        Accept: "application/json",
        ...(input.body ? { "Content-Type": "application/json" } : {}),
        ...(input.apiKey.trim() ? { Authorization: `Bearer ${input.apiKey}` } : {}),
      },
      body: input.body ? JSON.stringify(input.body) : undefined,
      redirect: "manual",
      signal: AbortSignal.timeout(input.timeoutMs),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "TimeoutError") {
      throw new Error("探测超时，请确认当前网络能访问该 Base URL。");
    }
    throw new Error("无法连接上游。请确认地址可达，且服务商允许浏览器直连（CORS）。");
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
