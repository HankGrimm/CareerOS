import { describe, expect, it } from "vitest";

import { isRequestTimeoutError, readJsonResponse, unexpectedHttpMessage } from "./read-json-response";

describe("readJsonResponse", () => {
  it("returns parsed JSON for a successful response", async () => {
    const response = new Response(JSON.stringify({ diagnosis: { summary: "ok" } }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
    await expect(readJsonResponse(response, { fallback: "失败" })).resolves.toEqual({
      diagnosis: { summary: "ok" },
    });
  });

  it("uses the API message when the JSON error body is valid", async () => {
    const response = new Response(JSON.stringify({ message: "缺少 API Key" }), { status: 503 });
    await expect(readJsonResponse(response, { fallback: "失败" })).rejects.toThrow("缺少 API Key");
  });

  it("does not surface HTML gateway pages as JSON parse errors", async () => {
    const response = new Response("<!DOCTYPE html><html><body>error</body></html>", { status: 524 });
    await expect(readJsonResponse(response, {
      fallback: "简历诊断失败，请稍后重试。",
      timeout: "诊断超时，网关没有等到结果。请稍后重试。",
    })).rejects.toThrow("诊断超时，网关没有等到结果。请稍后重试。");
  });

  it("treats empty bodies the same as HTML error pages", async () => {
    const response = new Response("", { status: 502 });
    await expect(readJsonResponse(response, { fallback: "失败" })).rejects.toThrow("请求超时");
  });
});

describe("unexpectedHttpMessage", () => {
  it("uses the timeout copy for gateway statuses", () => {
    expect(unexpectedHttpMessage(524, "失败", "超时")).toBe("超时");
    expect(unexpectedHttpMessage(500, "失败", "超时")).toBe("失败");
  });
});

describe("isRequestTimeoutError", () => {
  it("recognizes browser AbortSignal timeouts", () => {
    const timeout = new Error("signal timed out");
    timeout.name = "TimeoutError";
    expect(isRequestTimeoutError(timeout)).toBe(true);
    expect(isRequestTimeoutError(new Error("signal timed out"))).toBe(true);
    expect(isRequestTimeoutError(new Error("简历诊断失败"))).toBe(false);
  });
});
