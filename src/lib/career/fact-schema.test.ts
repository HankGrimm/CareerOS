import { describe, expect, it } from "vitest";

import {
  factFieldPointers,
  factTitle,
  getPointerValue,
  missingRequiredFields,
  parseFactData,
  setPointerValue,
} from "./fact-schema";

describe("career fact schema", () => {
  it("parses a WORK fact with empty highlights (highlights are optional in practice)", () => {
    const data = parseFactData({ kind: "WORK", company: "腾讯", role: "产品经理", start: "2024-03", end: "2024-09" });
    expect(getPointerValue(data as unknown as Record<string, unknown>, "/highlights")).toEqual([]);
    expect(factTitle(data)).toBe("腾讯 · 产品经理");
    expect(missingRequiredFields(data as unknown as Record<string, unknown>, "WORK")).toEqual([]);
  });

  it("detects missing required fields without inventing values", () => {
    const data = { kind: "WORK", company: "腾讯", start: "2024-03", end: "2024-09" } as unknown as Record<string, unknown>;
    expect(missingRequiredFields(data, "WORK")).toEqual(["/role"]);
  });

  it("enumerates and addresses leaf JSON Pointers", () => {
    const data = parseFactData({
      kind: "PROJECT", name: "校园二手平台", role: "前端负责人",
      highlights: ["完成交易流程", "接入登录"],
    });
    const pointers = factFieldPointers(data as unknown as Record<string, unknown>);
    expect(pointers).toContain("/name");
    expect(pointers).toContain("/highlights/0");
    expect(getPointerValue(data as unknown as Record<string, unknown>, "/highlights/1")).toBe("接入登录");
    const changed = setPointerValue(data as unknown as Record<string, unknown>, "/highlights/1", "重构登录");
    expect(getPointerValue(changed, "/highlights/1")).toBe("重构登录");
    expect(getPointerValue(data as unknown as Record<string, unknown>, "/highlights/1")).toBe("接入登录");
  });
});
