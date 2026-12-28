import { afterEach, describe, expect, it, vi } from "vitest";

import { browserBlockedMessage, detectGatewayProtocol, looksOpenAiCompatible, parseGatewayModels } from "./gateway-probe";

afterEach(() => vi.unstubAllGlobals());

describe("gateway probe", () => {
  it("parses OneAPI-style model lists", () => {
    expect(parseGatewayModels({
      data: [{ id: "grok-4.6" }, { id: "GLM-5.3-Flash" }, { id: "grok-4.6" }],
    })).toEqual(["grok-4.6", "GLM-5.3-Flash"]);
  });

  it("detects OpenAI-compatible gateways from /v1/models", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("/health")) {
        return new Response(JSON.stringify({ ok: false }), { status: 404 });
      }
      return new Response(
        JSON.stringify({ data: [{ id: "grok-4.6" }, { id: "gpt-5.6" }] }),
        { status: 200 },
      );
    }));

    const result = await detectGatewayProtocol({
      baseUrl: "https://oneapi-comate.baidu-int.com",
      apiKey: "sk-test",
    });
    expect(result.protocol).toBe("openai-chat");
    expect(result.supported).toBe(true);
    expect(result.models).toEqual(["grok-4.6", "gpt-5.6"]);
    expect(result.modelsUrl).toBe("https://oneapi-comate.baidu-int.com/v1/models");
  });

  it("treats 401 as OpenAI-compatible that still needs a valid key", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("/health")) {
        return new Response(JSON.stringify({ ok: false }), { status: 404 });
      }
      return new Response(
        JSON.stringify({ error: { message: "未提供令牌", type: "one_api_error" } }),
        { status: 401 },
      );
    }));

    const result = await detectGatewayProtocol({
      baseUrl: "https://oneapi-comate.baidu-int.com/v1",
      apiKey: "",
    });
    expect(result.protocol).toBe("openai-chat");
    expect(result.supported).toBe(true);
    expect(result.models).toEqual([]);
    expect(result.detail).toContain("有效 Key");
  });

  it("treats OneAPI intranet URLs as OpenAI-compatible even when the browser blocks the probe", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const result = await detectGatewayProtocol({
      baseUrl: "https://oneapi-comate.baidu-int.com/v1",
      apiKey: "sk-test",
    });
    expect(looksOpenAiCompatible("https://oneapi-comate.baidu-int.com/v1")).toBe(true);
    expect(result.protocol).toBe("openai-chat");
    expect(result.supported).toBe(true);
    expect(result.detail).toContain("跨域或内网拦截");
    expect(result.detail).not.toContain("Anthropic");
    expect(browserBlockedMessage("https://oneapi-comate.baidu-int.com/v1")).toContain("不等于协议不支持");
  });
});
