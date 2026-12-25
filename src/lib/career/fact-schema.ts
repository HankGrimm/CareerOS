import { z } from "zod";

export const careerFactKindSchema = z.enum([
  "EDUCATION", "WORK", "INTERNSHIP", "PROJECT", "COMPETITION",
  "AWARD", "SKILL", "COURSE", "VOLUNTEER", "OTHER",
]);

export const careerFactStatusSchema = z.enum([
  "DRAFT", "PENDING", "CONFIRMED", "DISPUTED", "REVOKED",
]);

export const careerFieldStatusSchema = z.enum([
  "AI_INFERRED", "PENDING", "CONFIRMED", "USER_EDITED", "REJECTED",
]);

export const careerSourceTypeSchema = z.enum([
  "USER_NARRATION", "MANUAL_ENTRY", "RESUME_IMPORT",
  "INTERVIEW_ANSWER", "AI_INFERENCE", "EXTERNAL_EVIDENCE",
]);

export const careerEvidenceKindSchema = z.enum([
  "LINK", "FILE", "CERTIFICATE", "DESCRIPTION", "REFERENCE",
]);

const highlights = z.array(z.string()).default([]);

// Field names deliberately align with ResumeContent (src/lib/types.ts:24-60)
// so reverse import is a direct field mapping and expression adaptation is lossless.
export const careerFactDataSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("EDUCATION"),
    school: z.string(), degree: z.string(), major: z.string(),
    gpa: z.string().optional(), start: z.string(), end: z.string(),
    highlights,
  }),
  z.object({
    kind: z.literal("WORK"),
    company: z.string(), role: z.string(), start: z.string(), end: z.string(),
    highlights, team: z.string().optional(), location: z.string().optional(),
  }),
  z.object({
    kind: z.literal("INTERNSHIP"),
    company: z.string(), role: z.string(), start: z.string(), end: z.string(),
    highlights, team: z.string().optional(), location: z.string().optional(),
  }),
  z.object({
    kind: z.literal("PROJECT"),
    name: z.string(), role: z.string(),
    start: z.string().optional(), end: z.string().optional(),
    highlights, link: z.string().optional(), tech: z.array(z.string()).optional(),
  }),
  z.object({
    kind: z.literal("COMPETITION"),
    name: z.string(), organizer: z.string().optional(), level: z.string().optional(),
    date: z.string().optional(), result: z.string().optional(), highlights,
  }),
  z.object({
    kind: z.literal("AWARD"),
    name: z.string(), issuer: z.string().optional(), date: z.string().optional(),
  }),
  z.object({
    kind: z.literal("SKILL"),
    name: z.string(), level: z.string().optional(), years: z.string().optional(),
  }),
  z.object({
    kind: z.literal("COURSE"),
    name: z.string(), organizer: z.string().optional(), date: z.string().optional(), highlights,
  }),
  z.object({
    kind: z.literal("VOLUNTEER"),
    organization: z.string(), role: z.string(),
    start: z.string().optional(), end: z.string().optional(), highlights,
  }),
  z.object({
    kind: z.literal("OTHER"),
    title: z.string(), highlights, note: z.string().optional(),
  }),
]);

export type CareerFactData = z.infer<typeof careerFactDataSchema>;
export type CareerFactKind = z.infer<typeof careerFactKindSchema>;
export type CareerFactStatus = z.infer<typeof careerFactStatusSchema>;
export type CareerFieldStatus = z.infer<typeof careerFieldStatusSchema>;
export type CareerSourceType = z.infer<typeof careerSourceTypeSchema>;
export type CareerEvidenceKind = z.infer<typeof careerEvidenceKindSchema>;

// highlights are intentionally NOT required everywhere: forcing them induces fabrication.
// See CAREER_STORYTELLER_DESIGN.md §4.3 and src/lib/ai-service.ts:450-456.
export const REQUIRED_FIELDS_BY_KIND: Record<CareerFactKind, string[]> = {
  EDUCATION: ["/school", "/degree", "/major", "/start", "/end"],
  WORK: ["/company", "/role", "/start", "/end"],
  INTERNSHIP: ["/company", "/role", "/start", "/end"],
  PROJECT: ["/name", "/role"],
  COMPETITION: ["/name"],
  AWARD: ["/name"],
  SKILL: ["/name"],
  COURSE: ["/name"],
  VOLUNTEER: ["/organization", "/role"],
  OTHER: ["/title"],
};

export const CONFIRMED_FIELD_STATUSES = new Set<CareerFieldStatus>(["CONFIRMED", "USER_EDITED"]);

export const FACT_KIND_LABELS: Record<CareerFactKind, string> = {
  EDUCATION: "教育经历",
  WORK: "工作经历",
  INTERNSHIP: "实习经历",
  PROJECT: "项目经历",
  COMPETITION: "比赛",
  AWARD: "获奖 / 证书",
  SKILL: "技能",
  COURSE: "课程 / 培训",
  VOLUNTEER: "志愿 / 社团",
  OTHER: "其他",
};

export const FACT_STATUS_LABELS: Record<CareerFactStatus, string> = {
  DRAFT: "草稿",
  PENDING: "待确认",
  CONFIRMED: "已确认",
  DISPUTED: "有冲突",
  REVOKED: "已撤回",
};

export const FIELD_STATUS_LABELS: Record<CareerFieldStatus, string> = {
  AI_INFERRED: "AI 推断",
  PENDING: "待确认",
  CONFIRMED: "已确认",
  USER_EDITED: "用户修订",
  REJECTED: "已否认",
};

export const FACT_FORM_FIELDS: Record<CareerFactKind, Array<{ key: string; label: string; multiline?: boolean }>> = {
  EDUCATION: [
    { key: "school", label: "学校" }, { key: "degree", label: "学历" },
    { key: "major", label: "专业" }, { key: "gpa", label: "GPA" },
    { key: "start", label: "开始时间" }, { key: "end", label: "结束时间" },
    { key: "highlights", label: "经历亮点（每行一条）", multiline: true },
  ],
  WORK: [
    { key: "company", label: "公司" }, { key: "role", label: "职位" },
    { key: "start", label: "开始时间" }, { key: "end", label: "结束时间" },
    { key: "team", label: "团队" }, { key: "location", label: "地点" },
    { key: "highlights", label: "工作成果（每行一条）", multiline: true },
  ],
  INTERNSHIP: [
    { key: "company", label: "公司" }, { key: "role", label: "职位" },
    { key: "start", label: "开始时间" }, { key: "end", label: "结束时间" },
    { key: "team", label: "团队" }, { key: "location", label: "地点" },
    { key: "highlights", label: "实习成果（每行一条）", multiline: true },
  ],
  PROJECT: [
    { key: "name", label: "项目名称" }, { key: "role", label: "担任角色" },
    { key: "link", label: "链接" }, { key: "start", label: "开始时间" },
    { key: "end", label: "结束时间" },
    { key: "highlights", label: "项目成果（每行一条）", multiline: true },
  ],
  COMPETITION: [
    { key: "name", label: "比赛名称" }, { key: "organizer", label: "主办方" },
    { key: "level", label: "级别" }, { key: "date", label: "时间" },
    { key: "result", label: "获奖结果" },
    { key: "highlights", label: "补充说明（每行一条）", multiline: true },
  ],
  AWARD: [
    { key: "name", label: "奖项名称" }, { key: "issuer", label: "颁发机构" },
    { key: "date", label: "获得时间" },
  ],
  SKILL: [
    { key: "name", label: "技能名称" }, { key: "level", label: "掌握程度" },
    { key: "years", label: "使用年限" },
  ],
  COURSE: [
    { key: "name", label: "课程名称" }, { key: "organizer", label: "机构" },
    { key: "date", label: "时间" },
    { key: "highlights", label: "收获（每行一条）", multiline: true },
  ],
  VOLUNTEER: [
    { key: "organization", label: "组织" }, { key: "role", label: "角色" },
    { key: "start", label: "开始时间" }, { key: "end", label: "结束时间" },
    { key: "highlights", label: "经历亮点（每行一条）", multiline: true },
  ],
  OTHER: [
    { key: "title", label: "标题" }, { key: "note", label: "备注" },
    { key: "highlights", label: "补充说明（每行一条）", multiline: true },
  ],
};

export function parseFactData(value: unknown): CareerFactData {
  return careerFactDataSchema.parse(value);
}

export function getPointerValue(data: Record<string, unknown>, pointer: string): unknown {
  const parts = pointer.split("/").slice(1).map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
  let current: unknown = data;
  for (const part of parts) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

export function setPointerValue(data: Record<string, unknown>, pointer: string, value: unknown): Record<string, unknown> {
  const parts = pointer.split("/").slice(1).map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
  if (parts.length === 0) throw new Error("Invalid JSON Pointer");
  const clone = structuredClone(data);
  let current = clone as Record<string, unknown>;
  for (const part of parts.slice(0, -1)) {
    if (current[part] === null || typeof current[part] !== "object") {
      current[part] = /^\d+$/.test(part) ? [] : {};
    }
    current = current[part] as Record<string, unknown>;
  }
  current[parts[parts.length - 1]] = value;
  return clone;
}

/** Enumerate every leaf JSON Pointer of a fact's data for field-level confirmation. */
export function factFieldPointers(data: Record<string, unknown>, prefix = ""): string[] {
  const paths: string[] = [];
  for (const [key, value] of Object.entries(data)) {
    const pointer = `${prefix}/${key}`;
    if (Array.isArray(value)) {
      value.forEach((item, index) => {
        const itemPointer = `${pointer}/${index}`;
        if (item !== null && typeof item === "object") {
          paths.push(...factFieldPointers(item as Record<string, unknown>, itemPointer));
        } else {
          paths.push(itemPointer);
        }
      });
    } else if (value !== null && typeof value === "object") {
      paths.push(...factFieldPointers(value as Record<string, unknown>, pointer));
    } else if (value !== undefined) {
      paths.push(pointer);
    }
  }
  return paths;
}

/**
 * Structural pointers that are not user claims, so they are never reviewed field by field.
 * `kind` is the discriminator of the union: it is chosen by classification, not asserted by the user.
 */
export const NON_REVIEWABLE_POINTERS = new Set(["/kind"]);

export function reviewableFieldPointers(data: Record<string, unknown>): string[] {
  return factFieldPointers(data).filter((path) => !NON_REVIEWABLE_POINTERS.has(path));
}

export function factTitle(data: CareerFactData): string {
  switch (data.kind) {
    case "EDUCATION": return [data.school, data.major || data.degree].filter(Boolean).join(" · ");
    case "WORK":
    case "INTERNSHIP": return [data.company, data.role].filter(Boolean).join(" · ");
    case "PROJECT": return data.name;
    case "COMPETITION": return data.name;
    case "AWARD": return data.name;
    case "SKILL": return data.name;
    case "COURSE": return data.name;
    case "VOLUNTEER": return [data.organization, data.role].filter(Boolean).join(" · ");
    case "OTHER": return data.title;
  }
}

export function factDates(data: CareerFactData): { startDate: string; endDate: string } {
  const anyData = data as Record<string, unknown>;
  if ("start" in anyData) return { startDate: String(anyData.start ?? ""), endDate: String(anyData.end ?? "") };
  if ("date" in anyData) return { startDate: String(anyData.date ?? ""), endDate: "" };
  if ("occurredAt" in anyData) return { startDate: String(anyData.occurredAt ?? ""), endDate: "" };
  return { startDate: "", endDate: "" };
}

export function missingRequiredFields(data: Partial<Record<string, unknown>>, kind: CareerFactKind): string[] {
  return REQUIRED_FIELDS_BY_KIND[kind].filter((path) => {
    const value = getPointerValue(data as Record<string, unknown>, path);
    return value === undefined || value === null || String(value).trim() === "";
  });
}
