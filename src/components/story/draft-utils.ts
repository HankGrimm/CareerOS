"use client";

import { USER_ADDED_QUOTE, type DraftConflict, type DraftField, type DraftItem } from "@/lib/career/draft-schema";
import {
  FACT_FORM_FIELDS, getPointerValue, reviewableFieldPointers, setPointerValue,
  type CareerFactKind,
} from "@/lib/career/fact-schema";

export type { DraftConflict, DraftField, DraftItem };

export type DraftRecord = {
  id: string;
  status: string;
  sourceType: string;
  sourceText: string;
  items: DraftItem[];
  conflicts: DraftConflict[];
  missingFields: string[];
  questions: string[];
  idempotencyKey: string;
  committedAt: string | null;
  committedFactIds: string[];
  createdAt: string;
  updatedAt: string;
};

export type DraftSummary = {
  id: string;
  status: string;
  sourceType: string;
  sourceText: string;
  questions: string[];
  missingFields: string[];
  conflicts: DraftConflict[];
  createdAt: string;
  updatedAt: string;
  committedAt: string | null;
};

export const DRAFT_STATUS_LABELS: Record<string, string> = {
  EXTRACTING: "抽取中",
  AWAITING_INFO: "待补充信息",
  AWAITING_CONFIRM: "待确认",
  PARTIALLY_CONFIRMED: "部分已确认",
  COMMITTED: "已入库",
  ABANDONED: "已放弃",
};

export const DRAFT_FIELD_STATUS_LABELS: Record<DraftField["status"], string> = {
  "ai-inferred": "AI 推断",
  pending: "待确认",
  confirmed: "已确认",
  "user-edited": "已修改",
  rejected: "已否认",
};

export const CONFLICT_TYPE_LABELS: Record<DraftConflict["type"], string> = {
  duplicate: "重复经历",
  "field-mismatch": "字段不一致",
  "timeline-overlap": "时间重叠（仅提示）",
  "number-mismatch": "数字不一致",
};

export function isConfirmed(status: DraftField["status"]): boolean {
  return status === "confirmed" || status === "user-edited";
}

export function pointerLabel(kind: CareerFactKind, path: string): string {
  const [key, index] = path.split("/").filter(Boolean);
  const field = FACT_FORM_FIELDS[kind].find((entry) => entry.key === key);
  const label = field?.label ?? key;
  return index === undefined ? label : `${label} ${Number(index) + 1}`;
}

export function displayValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map((entry) => String(entry)).join("\n");
  return JSON.stringify(value);
}

/** Rebuild field rows so they always cover exactly the reviewable pointers of `data`. */
export function syncDraftFields(item: DraftItem, statusForNew: DraftField["status"] = "pending"): DraftItem {
  const data = item.data as unknown as Record<string, unknown>;
  const existing = new Map(item.fields.map((field) => [field.path, field]));
  const fields = reviewableFieldPointers(data).map((path) => {
    const field = existing.get(path);
    if (field) return { ...field, value: getPointerValue(data, path) };
    return {
      path,
      value: getPointerValue(data, path),
      status: statusForNew,
      quote: USER_ADDED_QUOTE,
      conflictWith: [],
    } satisfies DraftField;
  });
  return { ...item, fields };
}

export function setDraftFieldValue(item: DraftItem, path: string, value: unknown): DraftItem {
  const data = setPointerValue(item.data as unknown as Record<string, unknown>, path, value);
  const next: DraftItem = {
    ...item,
    data: data as DraftItem["data"],
    fields: item.fields.map((field) => (field.path === path
      ? { ...field, value, status: "user-edited", quote: field.quote || USER_ADDED_QUOTE }
      : field)),
  };
  return syncDraftFields(next);
}

export function setDraftFieldStatus(item: DraftItem, path: string, status: DraftField["status"]): DraftItem {
  return {
    ...item,
    fields: item.fields.map((field) => (field.path === path ? { ...field, status } : field)),
  };
}

export function confirmAllFields(item: DraftItem): DraftItem {
  return {
    ...item,
    fields: item.fields.map((field) => (field.status === "rejected" ? field : { ...field, status: "confirmed" })),
  };
}

export function addHighlight(item: DraftItem): DraftItem {
  const data = item.data as unknown as Record<string, unknown>;
  const highlights = Array.isArray(data.highlights) ? [...(data.highlights as unknown[])] : [];
  highlights.push("");
  const next = { ...item, data: { ...data, highlights } as DraftItem["data"] };
  return syncDraftFields(next, "user-edited");
}

export function removePointer(item: DraftItem, path: string): DraftItem {
  const [key, index] = path.split("/").filter(Boolean);
  const data = { ...(item.data as unknown as Record<string, unknown>) };
  if (index === undefined) {
    delete data[key];
  } else if (Array.isArray(data[key])) {
    const list = [...(data[key] as unknown[])];
    list.splice(Number(index), 1);
    data[key] = list;
  }
  return syncDraftFields({ ...item, data: data as DraftItem["data"] }, "user-edited");
}

export function pendingFieldCount(items: DraftItem[]): number {
  return items.reduce(
    (total, item) => total + item.fields.filter((field) => !isConfirmed(field.status)).length,
    0,
  );
}
