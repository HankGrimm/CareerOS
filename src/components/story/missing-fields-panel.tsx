"use client";

import { AlertCircle } from "lucide-react";

import { pointerLabel, type DraftItem } from "./draft-utils";

/** One batch of follow-up questions (MIGRATION_PLAN.md §4.4 #11: ask everything at once). */
export function MissingFieldsPanel({
  items,
  missingFields,
  questions,
}: {
  items: DraftItem[];
  missingFields: string[];
  questions: string[];
}) {
  if (missingFields.length === 0 && questions.length === 0) return null;

  const labels = missingFields.map((entry) => {
    const [tempId, path] = entry.split(":");
    const item = items.find((candidate) => candidate.tempId === tempId);
    return item ? `${tempId} · ${pointerLabel(item.kind, path)}` : entry;
  });

  return (
    <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3">
      <div className="flex items-center gap-2 text-sm font-medium text-destructive">
        <AlertCircle className="h-4 w-4" /> 还缺 {missingFields.length} 个必填字段
      </div>
      {questions.length > 0 ? (
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
          {questions.map((question) => (
            <li key={question}>{question}</li>
          ))}
        </ul>
      ) : null}
      {labels.length > 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">待补充：{labels.join("、")}</p>
      ) : null}
      <p className="mt-2 text-xs text-muted-foreground">直接在下方字段里填写即可，填写后该字段会标记为「已修改」。</p>
    </div>
  );
}
