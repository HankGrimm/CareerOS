import { describe, expect, it } from "vitest";

import {
  BRAND_SUBTITLE,
  BRAND_TAGLINE,
  ENCOURAGEMENT_SCENES,
  encouragementForStatus,
  encouragementLine,
  isStalled,
  stalledLine,
} from "./encouragement";

describe("encouragement copy", () => {
  it("covers every designed scene", () => {
    expect(ENCOURAGEMENT_SCENES).toHaveLength(8);
    for (const scene of ENCOURAGEMENT_SCENES) {
      expect(encouragementLine(scene).length).toBeGreaterThan(0);
    }
  });

  it("keeps a scene stable for the same seed", () => {
    expect(encouragementLine("hero", 3)).toBe(encouragementLine("hero", 3));
  });

  it("never promises an outcome or ranks the user", () => {
    const banned = ["一定", "保证", "成功", "最优秀", "打败", "超过"];
    for (const scene of ENCOURAGEMENT_SCENES) {
      for (const seed of [0, 1, 2]) {
        const line = encouragementLine(scene, seed);
        for (const word of banned) expect(line).not.toContain(word);
      }
    }
  });

  it("does not hide a rejection behind positivity", () => {
    const line = encouragementForStatus("REJECTED", 0) ?? "";
    expect(line).toContain("不代表你不值得被选择");
  });

  it("shows nothing for a status that has no step to acknowledge", () => {
    expect(encouragementForStatus("ARCHIVED")).toBeNull();
    expect(encouragementForStatus("OFFER")).toBeNull();
  });

  it("only calls it stalled after two quiet weeks", () => {
    expect(isStalled(undefined)).toBe(false);
    expect(isStalled(13)).toBe(false);
    expect(isStalled(14)).toBe(true);
    expect(stalledLine(5)).toBeNull();
    expect(stalledLine(20)).not.toBeNull();
  });

  it("keeps the brand line free of hype", () => {
    expect(BRAND_TAGLINE).toBe("你的故事，由你书写。");
    expect(BRAND_SUBTITLE).toContain("找到自己想成为的人");
  });
});
