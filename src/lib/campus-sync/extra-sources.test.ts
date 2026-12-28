import { describe, expect, it } from "vitest";
import { parseGreenhouseBoard, parseHuEunList } from "./extra-sources";

describe("extra campus sources", () => {
  it("keeps complete HU-eun rows and skips javascript links or missing dates", () => {
    const records = parseHuEunList([
      {},
      {
        公司名称: "示例公司",
        招聘岗位: "AI 开发",
        更新时间: "2026/12/26",
        截止时间: "2027/1/6",
        招聘对象: ["2027届"],
        批次: ["实习"],
        工作地点: ["广州", "深圳"],
        官方公告: "https://mp.weixin.qq.com/s/abc",
        投递方式: "https://example.org/apply",
      },
      {
        公司名称: "乙",
        招聘岗位: "实习生",
        更新时间: "2026.12.23",
        截止时间: "2027/2/30",
        投递方式: "javascript:bad",
        官方公告: "https://example.org/notice",
      },
    ], "2026-12-28");
    expect(records).toHaveLength(2);
    expect(records[0].deadlineDate).toBe("2027-01-06");
    expect(records[0].location).toContain("广州");
    expect(records[1].applyUrl).toBeNull();
    expect(records[1].deadlineDate).toBeNull();
    expect(records[0].id.startsWith("hu-eun-")).toBe(true);
  });

  it("only keeps explicit intern or new-grad Greenhouse jobs in China-related cities", () => {
    const jobs = parseGreenhouseBoard({
      jobs: [
        {
          id: 7,
          title: "Software Engineer (Intern)",
          location: { name: "Hong Kong; Shanghai" },
          absolute_url: "https://boards.greenhouse.io/jumptrading/jobs/7",
          updated_at: "2026-12-25T19:00:00Z",
        },
        {
          id: 8,
          title: "Campus Recruiter",
          location: { name: "Shanghai" },
          absolute_url: "https://boards.greenhouse.io/jumptrading/jobs/8",
          updated_at: "2026-12-25T19:00:00Z",
        },
        {
          id: 9,
          title: "Software Engineer (Intern)",
          location: { name: "Berlin" },
          absolute_url: "https://boards.greenhouse.io/jumptrading/jobs/9",
          updated_at: "2026-12-25T19:00:00Z",
        },
      ],
    }, "jumptrading", "Jump Trading", "2026-12-28");
    expect(jobs).toHaveLength(1);
    expect(jobs[0].id).toBe("gh-jumptrading-7");
    expect(jobs[0].location).toContain("香港");
    expect(jobs[0].targets).toEqual([]);
    expect(jobs[0].recruitmentTypes).toEqual(["实习"]);
  });
});
