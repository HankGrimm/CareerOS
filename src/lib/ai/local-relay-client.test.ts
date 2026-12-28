import { afterEach, describe, expect, it, vi } from "vitest";

import { callLocalUpstream, LOCAL_AI_BRIDGE_ORIGIN, normalizeLocalBaseUrl } from "./local-relay-client";
import type { RelayTaskSpec } from "./relay-types";

const task: RelayTaskSpec = {
  taskId: "t1",
  providerId: "custom",
  model: "intranet-model",
  baseUrl: "https://oneapi-comate.baidu-int.com/v1",
  system: "system",
  prompt: "prompt",
  extraBody: { thinking: { type: "disabled" } },
  timeoutMs: 60_000,
  createdAt: new Date().toISOString(),
};

afterEach(() => vi.unstubAllGlobals());

function stubFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>, bridgeHealthy = false) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).includes("/health")) {
      return new Response(JSON.stringify({ ok: bridgeHealthy }), { status: bridgeHealthy ? 200 : 404 });
    }
    return handler(url, init);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("local relay client", () => {
  it("sends the key straight to the upstream and extracts the response text", async () => {
    const fetchMock = stubFetch(() => new Response(
      JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }),
      { status: 200 },
    ));

    const outcome = await callLocalUpstream(task, "sk-local-key");
    expect(outcome).toEqual({ ok: true, text: '{"ok":true}' });
    const chat = fetchMock.mock.calls.find(([url]) => String(url).includes("/chat/completions"));
    expect(chat).toBeTruthy();
    const [url, init] = chat as [string, RequestInit];
    expect(url).toBe("https://oneapi-comate.baidu-int.com/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk-local-key");
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe("intranet-model");
    expect(body.thinking).toEqual({ type: "disabled" });
  });

  it("routes through the local bridge when 127.0.0.1:18787 is healthy", async () => {
    const fetchMock = stubFetch(() => new Response(
      JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }),
      { status: 200 },
    ), true);

    const outcome = await callLocalUpstream(task, "sk-local-key");
    expect(outcome).toEqual({ ok: true, text: '{"ok":true}' });
    const chat = fetchMock.mock.calls.find(([url]) => String(url).includes("/chat/completions"));
    const [url, init] = chat as [string, RequestInit];
    expect(url).toBe(`${LOCAL_AI_BRIDGE_ORIGIN}/chat/completions`);
    expect((init.headers as Record<string, string>)["X-CareerOS-Upstream"]).toBe(
      "https://oneapi-comate.baidu-int.com/v1",
    );
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk-local-key");
  });

  it("does not fall back to ?key= because OneAPI treats that as 未提供令牌", async () => {
    stubFetch(() => new Response(
      JSON.stringify({ error: { message: "未提供令牌 (request id: 1)", type: "one_api_error" } }),
      { status: 401 },
    ));

    const outcome = await callLocalUpstream(task, "sk-local-key");
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error).toContain("未提供令牌");
      expect(outcome.error).toContain("Authorization");
    }
  });

  it("explains why protocol detection can succeed while chat POST fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const outcome = await callLocalUpstream(task, "sk-local-key");
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error).toContain("GET /v1/models");
      expect(outcome.error).toContain("Private Network Access");
    }
  });

  it("refuses to call upstream without a local key", async () => {
    const outcome = await callLocalUpstream(task, "");
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.error).toContain("本机 API Key");
  });

  it("normalizes a bare gateway origin to /v1", () => {
    expect(normalizeLocalBaseUrl("https://oneapi-comate.baidu-int.com")).toBe(
      "https://oneapi-comate.baidu-int.com/v1",
    );
    expect(normalizeLocalBaseUrl("https://oneapi-comate.baidu-int.com/v1/")).toBe(
      "https://oneapi-comate.baidu-int.com/v1",
    );
  });

  it("calls /v1/chat/completions and reports redirects clearly", async () => {
    const fetchMock = stubFetch(() => new Response(null, {
      status: 302,
      headers: { Location: "https://uuap.baidu.com/login" },
    }));

    const outcome = await callLocalUpstream({ ...task, baseUrl: "https://oneapi-comate.baidu-int.com" }, "sk-local-key");
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.error).toContain("/v1");
    const chat = fetchMock.mock.calls.find(([url]) => String(url).includes("/chat/completions"));
    const [url, init] = chat as [string, RequestInit];
    expect(url).toBe("https://oneapi-comate.baidu-int.com/v1/chat/completions");
    expect(init.redirect).toBe("manual");
  });
});
