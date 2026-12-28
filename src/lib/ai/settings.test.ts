import { describe, expect, it } from "vitest";

import { encryptLocalSecret } from "./secrets";
import {
  buildAiSettingsPatch,
  getEffectiveAiSettings,
  redactAiSettings,
  validateAiSettingsInput,
  type StoredAiSettings,
} from "./settings";

describe("AI settings helpers", () => {
  it("redacts API key material", () => {
    const encryptedKey = encryptLocalSecret("sk-1234567890abcdef");
    const redacted = redactAiSettings(stored({
      aiProvider: "openai",
      aiModel: "gpt-5.5",
      aiBaseUrl: "https://api.openai.com/v1",
      aiApiKey: encryptedKey,
    }));

    expect(redacted.hasApiKey).toBe(true);
    expect(redacted.apiKeyPreview).toBe("sk-1...cdef");
    expect(JSON.stringify(redacted)).not.toContain("1234567890abcdef");
    expect(JSON.stringify(redacted)).not.toContain(encryptedKey);
  });

  it("normalizes provider defaults when model and baseUrl are omitted", () => {
    const patch = buildAiSettingsPatch({
      aiProvider: "deepseek",
      aiModel: "",
      aiBaseUrl: "",
      aiApiKey: "",
      aiEnabled: true,
      aiTemperature: 0.3,
    });

    expect(patch.aiProvider).toBe("deepseek");
    expect(patch.aiModel).toBe("deepseek-flash");
    expect(patch.aiBaseUrl).toBe("https://api.deepseek.com/v1");
    expect(patch.aiTopP).toBe(1);
    expect(patch.aiMaxOutputTokens).toBe(0);
    expect(patch.aiThinking).toBe("auto");
    expect(patch.aiExtraBody).toBe("");
  });

  it("defaults to enabled while keeping keyless providers unavailable at runtime", () => {
    expect(validateAiSettingsInput({}).aiEnabled).toBe(true);

    const settings = stored({
      aiProvider: "openai",
      aiModel: "gpt-5.5",
      aiBaseUrl: "https://api.openai.com/v1",
      aiApiKey: "",
    });

    expect(redactAiSettings(settings).aiEnabled).toBe(true);
    expect(getEffectiveAiSettings(settings).enabled).toBe(false);
  });

  it("ignores the removed legacy AI toggle when the provider is available", () => {
    const settings = stored({
      aiProvider: "ollama",
      aiModel: "qwen3:8b",
      aiBaseUrl: "http://localhost:11434/v1",
      aiApiKey: "",
      aiEnabled: false,
      aiLastTestStatus: "success",
    });

    expect(redactAiSettings(settings).aiEnabled).toBe(true);
    expect(getEffectiveAiSettings(settings).enabled).toBe(true);
  });

  it("preserves an existing key unless clearApiKey is requested", () => {
    const existingKey = encryptLocalSecret("sk-existing-value");

    const preserved = buildAiSettingsPatch(
      {
        aiProvider: "openai",
        aiModel: "gpt-5.5",
        aiBaseUrl: "https://api.openai.com/v1",
        aiApiKey: "",
        aiEnabled: true,
        aiTemperature: 0.2,
      },
      { encryptedApiKey: existingKey },
    );

    const cleared = buildAiSettingsPatch(
      {
        aiProvider: "openai",
        aiModel: "gpt-5.5",
        aiBaseUrl: "https://api.openai.com/v1",
        aiApiKey: "",
        clearApiKey: true,
        aiEnabled: true,
        aiTemperature: 0.2,
      },
      { encryptedApiKey: existingKey },
    );

    expect(preserved.aiApiKey).toBe(existingKey);
    expect(cleared.aiApiKey).toBe("");
  });

  it("rejects invalid base URLs for editable providers", () => {
    expect(() =>
      validateAiSettingsInput({
        aiProvider: "custom-openai-compatible",
        aiModel: "gpt-5.5",
        aiBaseUrl: "not-a-url",
        aiApiKey: "sk-test",
        aiEnabled: true,
        aiTemperature: 0.3,
      }),
    ).toThrow("Base URL 格式不正确。");
  });

  it("rejects invalid extra body JSON", () => {
    expect(() =>
      validateAiSettingsInput({
        aiProvider: "custom-openai-compatible",
        aiModel: "GLM-4.5-Flash",
        aiBaseUrl: "https://api.z.ai/api/paas/v4",
        aiApiKey: "sk-test",
        aiExtraBody: "{not json",
      }),
    ).toThrow("Extra Body 不是合法 JSON。");
    expect(() =>
      validateAiSettingsInput({
        aiProvider: "custom-openai-compatible",
        aiModel: "GLM-4.5-Flash",
        aiBaseUrl: "https://api.z.ai/api/paas/v4",
        aiApiKey: "sk-test",
        aiExtraBody: "[1]",
      }),
    ).toThrow("Extra Body 必须是 JSON 对象。");
  });

  it("resolves sampling, thinking and extra body at runtime", () => {
    const runtime = getEffectiveAiSettings(stored({
      aiProvider: "custom-openai-compatible",
      aiModel: "GLM-4.5-Flash",
      aiBaseUrl: "https://api.z.ai/api/paas/v4",
      aiApiKey: encryptLocalSecret("sk-test"),
      aiTemperature: 0.2,
      aiTopP: 0.8,
      aiMaxOutputTokens: 1024,
      aiThinking: "disabled",
      aiExtraBody: '{"foo":1}',
    }));

    expect(runtime.temperature).toBe(0.2);
    expect(runtime.topP).toBe(0.8);
    expect(runtime.maxOutputTokens).toBe(1024);
    expect(runtime.thinking).toBe("disabled");
    expect(runtime.extraBody).toEqual({ foo: 1 });
  });

  it("omits unrestricted topP and max output from runtime settings", () => {
    const runtime = getEffectiveAiSettings(stored({
      aiProvider: "ollama",
      aiModel: "",
      aiBaseUrl: "",
      aiApiKey: "",
    }));

    expect(runtime.provider.id).toBe("ollama");
    expect(runtime.model).toBe("qwen3:8b");
    expect(runtime.baseUrl).toBe("http://localhost:11434/v1");
    expect(runtime.apiKey).toBe("");
    expect(runtime.requiresApiKey).toBe(false);
    expect(runtime.topP).toBeUndefined();
    expect(runtime.maxOutputTokens).toBeUndefined();
    expect(runtime.thinking).toBe("auto");
    expect(runtime.extraBody).toEqual({});
    expect(runtime.relayMode).toBe("SERVER");
  });

  it("clears the server key in LOCAL mode while keeping runtime enabled", () => {
    const encryptedKey = encryptLocalSecret("sk-should-not-be-stored");
    const patch = buildAiSettingsPatch({
      aiProvider: "openai",
      aiModel: "gpt-5.5",
      aiBaseUrl: "https://api.openai.com/v1",
      aiApiKey: "sk-new-key",
      aiRelayMode: "LOCAL",
      aiEnabled: true,
      aiTemperature: 0.3,
    }, { encryptedApiKey: encryptedKey });

    expect(patch.aiApiKey).toBe("");
    expect(patch.aiRelayMode).toBe("LOCAL");
    const runtime = getEffectiveAiSettings(stored({ aiProvider: "openai", aiApiKey: "", aiRelayMode: "LOCAL" }));
    expect(runtime.relayMode).toBe("LOCAL");
    expect(runtime.enabled).toBe(true);
    expect(runtime.apiKey).toBe("");
  });
});

function stored(overrides: Partial<StoredAiSettings> = {}): StoredAiSettings {
  return {
    aiProvider: "deepseek",
    aiModel: "deepseek-flash",
    aiBaseUrl: "https://api.deepseek.com/v1",
    aiApiKey: "",
    aiEnabled: true,
    aiTemperature: 0.3,
    aiTopP: 1,
    aiMaxOutputTokens: 0,
    aiThinking: "auto",
    aiExtraBody: "",
    aiLastTestedAt: null,
    aiLastTestStatus: "untested",
    ...overrides,
  };
}
