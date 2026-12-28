import { describe, expect, it } from "vitest";

import {
  buildExternalInterviewerPrompt,
  buildExternalResumeText,
} from "./interview-external-prompt";

const resume = {
  basics: { name: "张三", email: "a@b.com", phone: "13800000000", city: "广州", links: ["https://github.com/x"] },
  profile: { title: "后端开发实习生", summary: "做过高并发接口" },
  education: [{ school: "某大学", degree: "本科", major: "软件工程", start: "2021-09", end: "2025-06", gpa: "3.8", highlights: ["奖学金"] }],
  experiences: [],
  internships: [{ company: "腾讯", role: "后端实习生", start: "2024-03", end: "2024-09", highlights: ["负责增长实验"] }],
  projects: [{ name: "校园二手平台", role: "后端", highlights: ["完成交易流程"] }],
  skills: ["Java", "SQL"],
  awards: ["ACM 区域赛银奖"],
  selfReview: "踏实",
};

describe("external interviewer prompt", () => {
  it("keeps email, phone and links out of the resume text", () => {
    const text = buildExternalResumeText(resume);
    expect(text).toContain("腾讯 · 后端实习生");
    expect(text).toContain("负责增长实验");
    expect(text).not.toContain("a@b.com");
    expect(text).not.toContain("13800000000");
    expect(text).not.toContain("github.com");
  });

  it("packs mode, JD and resume into one copy-ready prompt", () => {
    const prompt = buildExternalInterviewerPrompt({
      mode: "project",
      jd: "负责接口开发，要求 Java 和 SQL",
      resume,
    });
    expect(prompt).toContain("一次只问一道题");
    expect(prompt).toContain("项目深挖");
    expect(prompt).toContain("负责接口开发");
    expect(prompt).toContain("校园二手平台");
    expect(prompt.trimEnd().endsWith("然后等我回答。")).toBe(true);
  });

  it("falls back to a general mock when no resume is selected", () => {
    const prompt = buildExternalInterviewerPrompt({ mode: "hr", jd: "HR 面", resume: null });
    expect(prompt).toContain("无法核验个人经历");
  });

  it("never emits an unclosed instruction for an empty resume object", () => {
    expect(buildExternalResumeText({})).toBe("");
  });
});
