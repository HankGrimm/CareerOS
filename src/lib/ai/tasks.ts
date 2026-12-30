import { generateText, type LanguageModel } from "ai";
import { z } from "zod";

import { createAiModel, getAiCallSettings } from "./client";
import { normalizeAiError } from "./errors";
import { getAiJobContext } from "./job-context";
import { createRelayTask } from "./relay-store";
import type { RelayImage } from "./relay-types";
import type { EffectiveAiSettings } from "./settings";

export type AiTaskResult<T> = {
  data: T;
  source: "ai" | "fallback";
  message: string;
};

export type AiObjectTaskInput<TSchema extends z.ZodType> = {
  settings: EffectiveAiSettings;
  schema: TSchema;
  system: string;
  prompt: string;
  fallback: z.infer<TSchema>;
  taskLabel: string;
  repairJson?: (text: string) => string;
};

/** Abort the model call before Cloudflare's ~100s 524, with room for JSON handling. */
export const AI_TASK_TIMEOUT_MS = 150_000;

export function aiTaskAbortSignal(parent?: AbortSignal) {
  const timeout = AbortSignal.timeout(getAiJobContext()?.timeoutMs ?? AI_TASK_TIMEOUT_MS);
  return parent ? AbortSignal.any([parent, timeout]) : timeout;
}

export type AiObjectExecutor = <TSchema extends z.ZodType>(input: {
  model: LanguageModel;
  schema: TSchema;
  system: string;
  prompt: string;
  temperature?: number;
  topP?: number;
  maxOutputTokens?: number;
  abortSignal?: AbortSignal;
  repairJson?: (text: string) => string;
}) => Promise<{ object: z.infer<TSchema> }>;

const connectionTestSchema = z.object({
  ok: z.boolean(),
});

export async function runAiObjectTask<TSchema extends z.ZodType>(
  input: AiObjectTaskInput<TSchema>,
  dependencies: { generateObject?: AiObjectExecutor; model?: LanguageModel } = {},
): Promise<AiTaskResult<z.infer<TSchema>>> {
  if (input.settings.relayMode === "LOCAL") {
    try {
      const relay = await runRelayTask({
        settings: input.settings,
        schema: input.schema,
        system: input.system,
        prompt: input.prompt,
      });
      return {
        data: parseObjectText(relay.text, input.schema, input.repairJson),
        source: "ai",
        message: `${input.taskLabel}已由本机浏览器直连 ${input.settings.provider.label} · ${input.settings.model} 完成。`,
      };
    } catch (error) {
      return fallbackResult(input, normalizeAiError(error).message);
    }
  }

  if (input.settings.requiresApiKey && !input.settings.apiKey) {
    return fallbackResult(input, "缺少 API Key，请先在设置页保存对应模型服务的密钥。");
  }

  if (!input.settings.enabled) {
    return fallbackResult(input, "当前使用本地规则结果。请在设置中连接 AI 后获取模型分析。");
  }

  try {
    const model = dependencies.model ?? createAiModel(input.settings);
    const executor = dependencies.generateObject ?? defaultGenerateObject;
    const result = await executor({
      model,
      schema: input.schema,
      system: input.system,
      prompt: input.prompt,
      ...getAiCallSettings(input.settings),
      abortSignal: aiTaskAbortSignal(),
      repairJson: input.repairJson,
    });

    return {
      data: input.schema.parse(result.object),
      source: "ai",
      message: `${input.taskLabel}已由 ${input.settings.provider.label} · ${input.settings.model} 完成。`,
    };
  } catch (error) {
    return fallbackResult(input, normalizeAiError(error).message);
  }
}

/** Dispatch a model call to the user's browser, which calls the upstream directly with its local key. */
export async function runRelayTask(input: {
  settings: EffectiveAiSettings;
  system: string;
  prompt: string;
  schema?: z.ZodType;
  images?: RelayImage[];
}): Promise<{ text: string }> {
  const { settings } = input;
  const callSettings = getAiCallSettings(settings);
  const extraBody = relayExtraBody(settings);
  const schemaDescription = input.schema ? JSON.stringify(z.toJSONSchema(input.schema)) : undefined;
  const system = `${input.system}\n必须仅返回一个 JSON 对象，不要使用 Markdown 代码块。`;
  const prompt = schemaDescription ? `JSON Schema：\n${schemaDescription}\n\n任务：\n${input.prompt}` : input.prompt;

  const { promise } = await createRelayTask({
    providerId: settings.providerId,
    model: settings.model,
    baseUrl: settings.baseUrl,
    system,
    prompt,
    schemaDescription,
    images: input.images,
    temperature: callSettings.temperature,
    topP: callSettings.topP,
    maxOutputTokens: callSettings.maxOutputTokens,
    extraBody,
  });

  const outcome = await promise;
  if (!outcome.ok) throw new Error(outcome.error);
  return { text: outcome.text };
}

export function relayExtraBody(settings: EffectiveAiSettings): Record<string, unknown> {
  const extras: Record<string, unknown> = { ...(settings.extraBody ?? {}) };
  if (settings.thinking && settings.thinking !== "auto") {
    extras.thinking = { type: settings.thinking };
  }
  return extras;
}

function parseObjectText<TSchema extends z.ZodType>(
  text: string,
  schema: TSchema,
  repairJson?: (text: string) => string,
): z.infer<TSchema> {
  let object: unknown;
  try {
    object = parseAiJsonResponse(text);
  } catch (error) {
    const repaired = repairJson?.(text);
    if (!repaired || repaired === text) throw error;
    object = parseAiJsonResponse(repaired);
  }
  return schema.parse(object);
}

export async function testAiConnection(
  settings: EffectiveAiSettings,
  dependencies: { generateObject?: AiObjectExecutor; model?: LanguageModel } = {},
) {
  return runAiObjectTask(
    {
      settings: { ...settings, enabled: true },
      schema: connectionTestSchema,
      system: "你是连接测试助手。请只返回 JSON，不要 Markdown。",
      prompt: '返回 {"ok": true} 表示连接可用。',
      fallback: { ok: false },
      taskLabel: "连接测试",
    },
    dependencies,
  );
}

async function defaultGenerateObject<TSchema extends z.ZodType>(input: {
  model: LanguageModel;
  schema: TSchema;
  system: string;
  prompt: string;
  temperature?: number;
  topP?: number;
  maxOutputTokens?: number;
  abortSignal?: AbortSignal;
  repairJson?: (text: string) => string;
}) {
  const schemaDescription = JSON.stringify(z.toJSONSchema(input.schema));
  const result = await generateText({
    model: input.model,
    system: `${input.system}\n必须仅返回一个 JSON 对象，不要使用 Markdown 代码块。`,
    prompt: `JSON Schema：\n${schemaDescription}\n\n任务：\n${input.prompt}`,
    temperature: input.temperature,
    ...(input.topP === undefined ? {} : { topP: input.topP }),
    ...(input.maxOutputTokens === undefined ? {} : { maxOutputTokens: input.maxOutputTokens }),
    maxRetries: 0,
    abortSignal: input.abortSignal ?? aiTaskAbortSignal(),
  });

  return { object: parseObjectText(result.text, input.schema, input.repairJson) };
}

export function parseAiJsonResponse(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim();
  const candidates = [trimmed, fenced].filter((candidate): candidate is string => Boolean(candidate));
  const objectStart = trimmed.indexOf("{");
  const objectEnd = trimmed.lastIndexOf("}");
  if (objectStart >= 0 && objectEnd > objectStart) candidates.push(trimmed.slice(objectStart, objectEnd + 1));

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // Try the next bounded JSON candidate.
    }
  }
  throw new Error("AI JSON parse failed: response did not contain a valid JSON object.");
}

function fallbackResult<TSchema extends z.ZodType>(
  input: AiObjectTaskInput<TSchema>,
  message: string,
): AiTaskResult<z.infer<TSchema>> {
  return {
    data: input.fallback,
    source: "fallback",
    message,
  };
}
