import { z } from "zod";

import {
  AI_PROVIDER_GROUPS,
  AI_PROVIDERS,
  DEFAULT_AI_PROVIDER_ID,
  getAiProvider,
  getCurrentAiModel,
  providerRequiresApiKey,
} from "./provider-registry";
import { decryptLocalSecret, encryptLocalSecret, previewSecret } from "./secrets";

export type AiTestStatus = "untested" | "success" | "failed";

export const AI_THINKING_MODES = ["auto", "enabled", "disabled"] as const;
export type AiThinkingMode = (typeof AI_THINKING_MODES)[number];

export const AI_RELAY_MODES = ["SERVER", "LOCAL"] as const;
export type AiRelayMode = (typeof AI_RELAY_MODES)[number];

export function normalizeAiRelayMode(value: string | null | undefined): AiRelayMode {
  return value === "LOCAL" ? "LOCAL" : "SERVER";
}

export type StoredAiSettings = {
  aiProvider: string;
  aiModel: string;
  aiBaseUrl: string;
  aiApiKey: string;
  aiEnabled: boolean;
  aiTemperature: number;
  aiTopP: number;
  aiMaxOutputTokens: number;
  aiThinking: string;
  aiExtraBody: string;
  aiRelayMode?: string | null;
  aiLastTestedAt: Date | string | null;
  aiLastTestStatus: string;
};

export type AiSettingsPatch = {
  aiProvider: string;
  aiModel: string;
  aiBaseUrl: string;
  aiApiKey: string;
  aiEnabled: boolean;
  aiTemperature: number;
  aiTopP: number;
  aiMaxOutputTokens: number;
  aiThinking: AiThinkingMode;
  aiExtraBody: string;
  aiRelayMode: AiRelayMode;
  aiLastTestStatus: AiTestStatus;
};

export type RedactedAiSettings = {
  aiProvider: string;
  aiModel: string;
  aiBaseUrl: string;
  aiEnabled: boolean;
  aiTemperature: number;
  aiTopP: number;
  aiMaxOutputTokens: number;
  aiThinking: AiThinkingMode;
  aiExtraBody: string;
  aiRelayMode?: AiRelayMode;
  relayUserId?: string;
  aiLastTestedAt: string | null;
  aiLastTestStatus: AiTestStatus;
  hasApiKey: boolean;
  apiKeyPreview: string;
  requiresApiKey: boolean;
};

export type EffectiveAiSettings = {
  provider: ReturnType<typeof getAiProvider>;
  providerId: string;
  model: string;
  baseUrl: string;
  apiKey: string;
  enabled: boolean;
  temperature: number;
  topP?: number;
  maxOutputTokens?: number;
  thinking?: AiThinkingMode;
  extraBody?: Record<string, unknown>;
  relayMode?: AiRelayMode;
  requiresApiKey: boolean;
};

const extraBodySchema = z.string().trim().max(4_000).optional().default("");

const aiSettingsInputSchema = z.object({
  aiProvider: z.string().trim().min(1).default(DEFAULT_AI_PROVIDER_ID),
  aiModel: z.string().trim().optional().default(""),
  aiBaseUrl: z.string().trim().optional().default(""),
  aiApiKey: z.string().optional().default(""),
  clearApiKey: z.boolean().optional().default(false),
  aiEnabled: z.boolean().optional().default(true),
  aiTemperature: z.coerce.number().min(0).max(2).optional().default(0.3),
  aiTopP: z.coerce.number().min(0).max(1).optional().default(1),
  aiMaxOutputTokens: z.coerce.number().int().min(0).max(128_000).optional().default(0),
  aiThinking: z.enum(AI_THINKING_MODES).optional().default("auto"),
  aiExtraBody: extraBodySchema,
  aiRelayMode: z.enum(AI_RELAY_MODES).optional().default("SERVER"),
});

export type AiSettingsInput = z.input<typeof aiSettingsInputSchema>;

export const AI_SETTINGS_REGISTRY = {
  groups: AI_PROVIDER_GROUPS,
  providers: AI_PROVIDERS,
};

export function validateAiSettingsInput(input: AiSettingsInput) {
  const parsed = aiSettingsInputSchema.parse(input);
  const provider = getAiProvider(parsed.aiProvider);
  const model = getCurrentAiModel(provider.id, parsed.aiModel);
  const baseUrl = parsed.aiBaseUrl || provider.baseUrl;
  const extraBody = normalizeExtraBody(parsed.aiExtraBody);

  if (!isValidUrl(baseUrl)) {
    throw new Error("Base URL 格式不正确。");
  }

  return {
    ...parsed,
    aiProvider: provider.id,
    aiModel: model,
    aiBaseUrl: normalizeBaseUrl(baseUrl),
    aiExtraBody: extraBody,
  };
}

export function buildAiSettingsPatch(
  input: AiSettingsInput,
  existing: { encryptedApiKey?: string | null } = {},
): AiSettingsPatch {
  const validated = validateAiSettingsInput(input);
  const previousKey = existing.encryptedApiKey ?? "";
  // LOCAL mode never stores the key on the server; it lives in the browser only.
  const nextKey = validated.aiRelayMode === "LOCAL" || validated.clearApiKey
    ? ""
    : validated.aiApiKey.trim()
      ? encryptLocalSecret(validated.aiApiKey)
      : previousKey;
  return {
    aiProvider: validated.aiProvider,
    aiModel: validated.aiModel,
    aiBaseUrl: validated.aiBaseUrl,
    aiApiKey: nextKey,
    aiEnabled: true,
    aiTemperature: validated.aiTemperature,
    aiTopP: validated.aiTopP,
    aiMaxOutputTokens: validated.aiMaxOutputTokens,
    aiThinking: validated.aiThinking,
    aiExtraBody: validated.aiExtraBody,
    aiRelayMode: validated.aiRelayMode,
    aiLastTestStatus: "untested",
  };
}

export function redactAiSettings(settings: StoredAiSettings): RedactedAiSettings {
  const effective = getEffectiveAiSettings(settings);

  return {
    aiProvider: effective.providerId,
    aiModel: effective.model,
    aiBaseUrl: effective.baseUrl,
    aiEnabled: true,
    aiTemperature: effective.temperature,
    aiTopP: settings.aiTopP,
    aiMaxOutputTokens: settings.aiMaxOutputTokens,
    aiThinking: normalizeThinking(settings.aiThinking),
    aiExtraBody: settings.aiExtraBody ?? "",
    aiRelayMode: normalizeAiRelayMode(settings.aiRelayMode),
    aiLastTestedAt: toIsoString(settings.aiLastTestedAt),
    aiLastTestStatus: normalizeTestStatus(settings.aiLastTestStatus),
    hasApiKey: Boolean(effective.apiKey),
    apiKeyPreview: previewSecret(effective.apiKey),
    requiresApiKey: effective.requiresApiKey,
  };
}

export function getEffectiveAiSettings(settings: StoredAiSettings): EffectiveAiSettings {
  const provider = getAiProvider(settings.aiProvider);
  const model = getCurrentAiModel(provider.id, settings.aiModel);
  const baseUrl = normalizeBaseUrl(settings.aiBaseUrl?.trim() || provider.baseUrl);
  const apiKey = decryptLocalSecret(settings.aiApiKey);
  const requiresApiKey = providerRequiresApiKey(provider.id);
  const relayMode = normalizeAiRelayMode(settings.aiRelayMode);

  return {
    provider,
    providerId: provider.id,
    model,
    baseUrl,
    apiKey,
    enabled: Boolean(!requiresApiKey || apiKey || relayMode === "LOCAL"),
    temperature: settings.aiTemperature,
    topP: settings.aiTopP < 1 ? settings.aiTopP : undefined,
    maxOutputTokens: settings.aiMaxOutputTokens > 0 ? settings.aiMaxOutputTokens : undefined,
    thinking: normalizeThinking(settings.aiThinking),
    extraBody: parseStoredExtraBody(settings.aiExtraBody),
    relayMode,
    requiresApiKey,
  };
}

export function normalizeTestStatus(value: string | null | undefined): AiTestStatus {
  if (value === "success" || value === "failed") return value;
  return "untested";
}

export function normalizeThinking(value: string | null | undefined): AiThinkingMode {
  if (value === "enabled" || value === "disabled" || value === "auto") return value;
  return "auto";
}

export function parseExtraBody(value: string | null | undefined): Record<string, unknown> {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error("Extra Body 不是合法 JSON。");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Extra Body 必须是 JSON 对象。");
  }
  return parsed as Record<string, unknown>;
}

function parseStoredExtraBody(value: string | null | undefined): Record<string, unknown> {
  try {
    return parseExtraBody(value);
  } catch {
    return {};
  }
}

function normalizeExtraBody(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return "";
  return JSON.stringify(parseExtraBody(trimmed));
}

function normalizeBaseUrl(value: string) {
  return value.replace(/\/+$/, "");
}

function isValidUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function toIsoString(value: Date | string | null) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
