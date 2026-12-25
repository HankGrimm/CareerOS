"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import { CONFLICT_TYPE_LABELS, displayValue, type DraftConflict } from "./draft-utils";

/**
 * Side-by-side conflict view (MIGRATION_PLAN.md §4.5): the draft value and the stored value
 * are both shown, and the user picks which one survives — the server never decides.
 */
export function ConflictCompare({
  conflicts,
  disabled,
  onReviseExisting,
  onKeepExisting,
}: {
  conflicts: DraftConflict[];
  disabled?: boolean;
  onReviseExisting: (conflict: DraftConflict) => void;
  onKeepExisting: (conflict: DraftConflict) => void;
}) {
  if (conflicts.length === 0) return null;

  return (
    <div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
      <p className="text-sm font-medium">需要你决定（{conflicts.length}）</p>
      {conflicts.map((conflict) => {
        const advisory = conflict.type === "timeline-overlap";
        return (
          <div key={`${conflict.type}-${conflict.factId}-${conflict.path ?? ""}`} className="rounded-md border bg-card p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={advisory ? "secondary" : "destructive"}>{CONFLICT_TYPE_LABELS[conflict.type]}</Badge>
              {conflict.path ? <span className="text-xs text-muted-foreground">{conflict.path}</span> : null}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{conflict.note}</p>

            {conflict.path ? (
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <div className="rounded-md border p-2">
                  <p className="text-xs text-muted-foreground">草稿值</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm">{displayValue(conflict.draftValue) || "（空）"}</p>
                </div>
                <div className="rounded-md border p-2">
                  <p className="text-xs text-muted-foreground">已有值</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm">{displayValue(conflict.existingValue) || "（空）"}</p>
                </div>
              </div>
            ) : null}

            {advisory ? (
              <p className="mt-2 text-xs text-muted-foreground">时间重叠不阻塞入库，仅供核对。</p>
            ) : (
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" variant="outline" disabled={disabled} onClick={() => onReviseExisting(conflict)}>
                  以草稿为准（修订已有经历）
                </Button>
                <Button size="sm" variant="outline" disabled={disabled} onClick={() => onKeepExisting(conflict)}>
                  保留已有（移除这条草稿）
                </Button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
