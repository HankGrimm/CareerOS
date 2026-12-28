import { describe, expect, it } from "vitest";
import type { CampusRecord } from "../campus";
import { campusIdentityKey } from "./identity";
import { mergeCampusRecords } from "./parse-potato";

function record(partial: Partial<CampusRecord> & Pick<CampusRecord, "id" | "company">): CampusRecord {
  return {
    companyType: "民企",
    industry: "互联网",
    recruitmentTypes: ["秋招"],
    targets: ["2027届"],
    location: "北京",
    positions: "研发",
    updatedAt: "2026-12-20",
    deadlineRaw: "招满为止",
    deadlineDate: null,
    applyUrl: "https://example.com/apply",
    noticeUrl: null,
    exams: [],
    reviewNote: "",
    sourceRows: "test",
    ...partial,
  };
}

describe("campus identity and pool merge", () => {
  it("collapses the same WeChat notice from two sources into one listing", () => {
    const potato = record({
      id: "td-aaaa",
      company: "示例科技",
      noticeUrl: "https://mp.weixin.qq.com/s/abc123?token=1",
      updatedAt: "2026-12-20",
      sourceRows: "potato:3",
    });
    const extra = record({
      id: "hu-bbbb",
      company: "示例科技",
      positions: "研发工程师",
      noticeUrl: "https://mp.weixin.qq.com/s/abc123",
      updatedAt: "2026-12-26",
      reviewNote: "来源：HU-eun 校招汇总",
      sourceRows: "hu-eun",
    });
    expect(campusIdentityKey(potato)).toBe(campusIdentityKey(extra));
    const merged = mergeCampusRecords([[potato], [extra]], "2026-12-28");
    expect(merged).toHaveLength(1);
    expect(merged[0].id).toBe("td-aaaa");
    expect(merged[0].updatedAt).toBe("2026-12-26");
    expect(merged[0].sourceRows).toContain("potato");
    expect(merged[0].sourceRows).toContain("hu-eun");
  });

  it("keeps distinct Greenhouse jobs that only share a company careers page", () => {
    const generic = record({
      id: "td-cccc",
      company: "Jump Trading",
      applyUrl: "https://www.jumptrading.com/careers/",
      positions: "校园招聘",
    });
    const intern = record({
      id: "gh-jumptrading-7",
      company: "Jump Trading",
      positions: "Software Engineer (Intern)",
      location: "香港; 上海",
      applyUrl: "https://boards.greenhouse.io/jumptrading/jobs/7",
      recruitmentTypes: ["实习"],
      targets: [],
    });
    expect(campusIdentityKey(generic)).not.toBe(campusIdentityKey(intern));
    expect(mergeCampusRecords([[generic], [intern]], "2026-12-28")).toHaveLength(2);
  });
});
