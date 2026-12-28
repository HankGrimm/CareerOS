import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";

import type { EffectiveAiSettings } from "./settings";

export function createAiModel(config: EffectiveAiSettings) {
  const fetch = wrapFetchWithExtraBody(config);
  if (config.providerId === "openai") {
    return createOpenAI({ apiKey: config.apiKey, baseURL: config.baseUrl, ...(fetch ? { fetch } : {}) })(config.model);
  }
  // The official adapter preserves signed/encrypted reasoning across tool calls.
  if (["openrouter", "anthropic-via-openrouter", "gemini-via-openrouter"].includes(config.providerId)) {
    return createOpenRouter({ apiKey: config.apiKey, baseURL: config.baseUrl, ...(fetch ? { fetch } : {}) })(config.model);
  }
  const provider = createOpenAICompatible({
    name: config.providerId,
    apiKey: config.apiKey || undefined,
    baseURL: config.baseUrl,
    ...(fetch ? { fetch } : {}),
    transformRequestBody: (body) => applyCompatibleRequestBody(config, body),
  });

  return provider(config.model);
}

export function getAiCallSettings(config: EffectiveAiSettings) {
  return {
    temperature: getAiTemperature(config),
    ...(config.topP === undefined ? {} : { topP: config.topP }),
    ...(config.maxOutputTokens === undefined ? {} : { maxOutputTokens: config.maxOutputTokens }),
  };
}

export function getAiTemperature(config: EffectiveAiSettings) {
  // Fixed-sampling models also appear behind gateways; use the model ID there.
  const model = config.model.split("/").at(-1) ?? config.model;
  return /^(?:gpt-[56](?:\.|-|$)|kimi-k3\.1(?:-|$)|minimax-(?:m3(?:\.|-|$)|m4$)|claude-(?:fable-5|(?:opus|sonnet|haiku)-5[.-]5)(?:\.|-|$))/i.test(model)
    ? undefined : config.temperature;
}

function wrapFetchWithExtraBody(config: EffectiveAiSettings): typeof fetch | undefined {
  const extras = extraRequestFields(config);
  if (!Object.keys(extras).length) return undefined;
  return async (input, init) => {
    const nextInit = mergeJsonRequestBody(init, extras);
    return fetch(input, nextInit);
  };
}

function applyCompatibleRequestBody(config: EffectiveAiSettings, body: Record<string, unknown>) {
  const next = { ...body, ...extraRequestFields(config) };
  if (config.providerId === "minimax") next.reasoning_split = true;
  return next;
}

function extraRequestFields(config: EffectiveAiSettings) {
  const extras: Record<string, unknown> = { ...(config.extraBody ?? {}) };
  if (config.thinking && config.thinking !== "auto") {
    extras.thinking = { type: config.thinking };
  }
  return extras;
}

function mergeJsonRequestBody(init: RequestInit | undefined, extras: Record<string, unknown>): RequestInit {
  if (!init?.body || typeof init.body !== "string" || !Object.keys(extras).length) return init ?? {};
  try {
    const parsed = JSON.parse(init.body) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return init;
    return { ...init, body: JSON.stringify({ ...(parsed as Record<string, unknown>), ...extras }) };
  } catch {
    return init;
  }
}
