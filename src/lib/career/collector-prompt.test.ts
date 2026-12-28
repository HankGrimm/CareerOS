import { describe, expect, it } from "vitest";

import {
  COLLECTOR_PROMPT,
  DUMP_END,
  DUMP_START,
  buildPendingDraftFromDump,
  extractDumpBody,
  parseCollectorDump,
} from "./collector-prompt";
import { careerFactIdentity, type ExistingFactIdentity } from "./fact-identity";
import { parseFactData } from "./fact-schema";

const sampleDump = `${DUMP_START}
【经历】
类型：实习经历
公司：腾讯
职位：产品经理
开始时间：2024年3月
结束时间：2024年9月
职责/成果：
- 负责增长实验
- 把转化率从 3% 提到 4.5%
原文原话：2024年3月到9月在腾讯做产品经理实习，负责增长实验
【经历】
类型：教育经历
学校：某大学
学历：本科
专业：软件工程
开始时间：2021-09
结束时间：2025-06
原文原话：我在某大学读软件工程本科
【经历】
类型：技能
名称：Python
掌握程度：熟练
原文原话：Python 比较熟
${DUMP_END}`;

describe("collector dump parsing", () => {
  it("keeps a single copy-ready prompt with dump fences", () => {
    expect(COLLECTOR_PROMPT).toContain(DUMP_START);
    expect(COLLECTOR_PROMPT).toContain("一次只问一块");
    expect(COLLECTOR_PROMPT).toContain("不要输出 JSON");
  });

  it("parses a fenced dump into pending draft items without inventing missing facts", () => {
    const items = parseCollectorDump(sampleDump);
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({
      kind: "INTERNSHIP",
      data: {
        kind: "INTERNSHIP",
        company: "腾讯",
        role: "产品经理",
        start: "2024-03",
        end: "2024-09",
        highlights: ["负责增长实验", "把转化率从 3% 提到 4.5%"],
      },
    });
    expect(items[0].fields.every((field) => field.status === "pending")).toBe(true);
    expect(items[0].fields.find((field) => field.path === "/company")?.quote).toContain("腾讯");
    expect(items[1].kind).toBe("EDUCATION");
    expect(items[2].data).toMatchObject({ kind: "SKILL", name: "Python", level: "熟练" });
  });

  it("still parses when the user forgets the dump fences but keeps the 经历 blocks", () => {
    const body = extractDumpBody("下面是整理结果\n【经历】\n类型：项目经历\n项目名称：校园二手平台\n担任角色：前端\n原文原话：我做了校园二手平台前端");
    expect(body).toContain("校园二手平台");
    const items = parseCollectorDump(body ?? "");
    expect(items[0]?.data).toMatchObject({ kind: "PROJECT", name: "校园二手平台", role: "前端" });
  });

  it("does not treat free-form narration as a dump", () => {
    expect(extractDumpBody("2024年3月到2024年9月在腾讯做产品经理实习")).toBeNull();
    expect(parseCollectorDump("随便一段没有结构的口述")).toEqual([]);
  });

  it("leaves unknown numbers alone and keeps fields pending when building a draft", () => {
    const existingData = parseFactData({ kind: "INTERNSHIP", company: "腾讯", role: "产品经理", start: "2024-03", end: "2024-09" });
    const existing: ExistingFactIdentity[] = [{
      id: "fact-1",
      kind: "INTERNSHIP",
      identityKey: careerFactIdentity("INTERNSHIP", existingData),
      data: existingData,
      title: "腾讯 · 产品经理",
    }];
    const outcome = buildPendingDraftFromDump({ sourceText: sampleDump, existingFacts: existing });
    expect(outcome?.ok).toBe(true);
    expect(outcome?.items[0].duplicateOf).toBe("fact-1");
    expect(outcome?.conflicts.some((conflict) => conflict.type === "duplicate")).toBe(true);
    expect(outcome?.items.every((item) => item.fields.every((field) => field.status === "pending"))).toBe(true);
  });

  it("does not hijack a revision of an existing fact", () => {
    expect(buildPendingDraftFromDump({ sourceText: sampleDump, targetFactId: "fact-1" })).toBeNull();
  });

  it("keeps the dump block as provenance when 原文原话 is missing", () => {
    const items = parseCollectorDump(`【经历】\n类型：其他\n标题：社团活动\n`);
    expect(items[0]?.kind).toBe("OTHER");
    expect(items[0]?.data).toMatchObject({ kind: "OTHER", title: "社团活动" });
    expect(items[0]?.fields[0]?.quote).toContain("社团活动");
    expect(items[0]?.fields.every((field) => field.status === "pending")).toBe(true);
  });
});
