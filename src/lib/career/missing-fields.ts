import { FACT_FORM_FIELDS, FACT_KIND_LABELS, getPointerValue, REQUIRED_FIELDS_BY_KIND } from "./fact-schema";
import type { DraftItem, DraftStatus } from "./draft-schema";

const REASONS: Record<string, string> = {
  "/school": "用于唯一识别这段教育经历",
  "/degree": "用于区分学历层次",
  "/major": "用于区分专业方向",
  "/start": "用于排列时间线并避免与已有经历重复",
  "/end": "用于排列时间线并判断当前是否仍在进行",
  "/company": "用于唯一识别这段经历",
  "/role": "用于区分你在其中的职责",
  "/name": "用于唯一识别这个项目或奖项",
  "/organization": "用于唯一识别这个组织",
  "/title": "用于给这条经历一个可识别的标题",
};

export function analyzeMissingFields(items: DraftItem[]): string[] {
  const missing: string[] = [];
  for (const item of items) {
    for (const path of REQUIRED_FIELDS_BY_KIND[item.kind]) {
      const value = getPointerValue(item.data as unknown as Record<string, unknown>, path);
      if (value === undefined || value === null || String(value).trim() === "") {
        missing.push(`${item.tempId}:${path}`);
      }
    }
  }
  return missing;
}

/** Ask everything in one batch (SKILL.md:39); never interrupt field by field. */
export function buildFollowUpQuestions(items: DraftItem[], missingFields: string[]): string[] {
  const questions: string[] = [];
  for (const item of items) {
    const itemMissing = missingFields.filter((entry) => entry.startsWith(`${item.tempId}:`)).map((entry) => entry.split(":")[1]);
    if (itemMissing.length === 0) continue;
    const labels = itemMissing.map((path) => {
      const key = path.slice(1);
      const label = FACT_FORM_FIELDS[item.kind].find((f) => f.key === key)?.label ?? key;
      return `${label}（${REASONS[path] ?? "补全这条经历"}）`;
    });
    questions.push(`关于这条「${FACT_KIND_LABELS[item.kind]}」经历，请补充：${labels.join("、")}。`);
  }
  return questions;
}

export function computeDraftStatus(
  items: DraftItem[],
  missingFields: string[],
  hasConfirmedFields: boolean,
): DraftStatus {
  if (missingFields.length > 0) return "AWAITING_INFO";
  return hasConfirmedFields ? "PARTIALLY_CONFIRMED" : "AWAITING_CONFIRM";
}
