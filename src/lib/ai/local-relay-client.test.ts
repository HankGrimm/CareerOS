import { afterEach, describe, expect, it, vi } from "vitest";

import { callLocalUpstream, normalizeLocalBaseUrl } from "./local-relay-client";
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

describe("local relay client", () => {
  it("sends the key straight to the upstream and extracts the response text", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }),
      { status: 200 },
    ));
    vi.stubGlobal("fetch", fetchMock);

    const outcome = await callLocalUpstream(task, "sk-local-key");
    expect(outcome).toEqual({ ok: true, text: '{"ok":true}' });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://oneapi-comate.baidu-int.com/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk-local-key");
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe("intranet-model");
    expect(body.thinking).toEqual({ type: "disabled" });
  });

  it("retries without a CORS preflight when Authorization POST is blocked", async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(new Response(
        JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }),
        { status: 200 },
      ));
    vi.stubGlobal("fetch", fetchMock);

    const outcome = await callLocalUpstream(task, "sk-local-key");
    expect(outcome).toEqual({ ok: true, text: '{"ok":true}' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toContain("https://oneapi-comate.baidu-int.com/v1/chat/completions?key=");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("text/plain");
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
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
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, {
      status: 302,
      headers: { Location: "https://uuap.baidu.com/login" },
    }));
    vi.stubGlobal("fetch", fetchMock);

    const outcome = await callLocalUpstream({ ...task, baseUrl: "https://oneapi-comate.baidu-int.com" }, "sk-local-key");
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.error).toContain("/v1");
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://oneapi-comate.baidu-int.com/v1/chat/completions");
    expect(init.redirect).toBe("manual");
  });
});
