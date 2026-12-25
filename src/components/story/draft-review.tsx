"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCheck, Plus, Save, Send, Trash2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FACT_KIND_LABELS, getPointerValue } from "@/lib/career/fact-schema";

import { ConflictCompare } from "./conflict-compare";
import {
  DRAFT_STATUS_LABELS, addHighlight, confirmAllFields, pendingFieldCount, removePointer,
  setDraftFieldStatus, setDraftFieldValue, syncDraftFields,
  type DraftConflict, type DraftItem, type DraftRecord,
} from "./draft-utils";
import { FactFieldRow } from "./fact-field-row";
import { MissingFieldsPanel } from "./missing-fields-panel";

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `请求失败（${response.status}）`);
  return payload as T;
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function itemForConflict(items: DraftItem[], conflict: DraftConflict): DraftItem | undefined {
  if (conflict.path) {
    const match = items.find((item) => sameValue(
      getPointerValue(item.data as unknown as Record<string, unknown>, conflict.path as string),
      conflict.draftValue,
    ));
    if (match) return match;
  }
  return items.find((item) => !item.targetFactId) ?? items[0];
}

export function DraftReview({ draftId, onChanged }: { draftId: string; onChanged: () => void }) {
  const [draft, setDraft] = useState<DraftRecord | null>(null);
  const [items, setItems] = useState<DraftItem[]>([]);
  const [conflicts, setConflicts] = useState<DraftConflict[]>([]);
  const [missingFields, setMissingFields] = useState<string[]>([]);
  const [questions, setQuestions] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const applyDraft = useCallback((record: DraftRecord) => {
    setDraft(record);
    setItems((record.items ?? []).map((item) => syncDraftFields(item)));
    setConflicts(record.conflicts ?? []);
    setMissingFields(record.missingFields ?? []);
    setQuestions(record.questions ?? []);
    setDirty(false);
  }, []);

  const load = useCallback(async () => {
    try {
      setError("");
      const payload = await apiFetch<{ draft: DraftRecord }>(`/api/career/drafts/${draftId}`);
      applyDraft(payload.draft);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载草稿失败");
    }
  }, [applyDraft, draftId]);

  useEffect(() => {
    void load();
  }, [load]);

  function updateItem(tempId: string, update: (item: DraftItem) => DraftItem) {
    setItems((current) => current.map((item) => (item.tempId === tempId ? update(item) : item)));
    setDirty(true);
  }

  async function save(): Promise<DraftRecord | null> {
    if (!draft) return null;
    setBusy(true);
    try {
      setError("");
      const payload = await apiFetch<{ draft: DraftRecord }>(`/api/career/drafts/${draftId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items, expectedUpdatedAt: draft.updatedAt }),
      });
      applyDraft(payload.draft);
      setMessage("草稿已保存。");
      onChanged();
      return payload.draft;
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存草稿失败");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    if (!draft) return;
    const saved = dirty ? await save() : draft;
    if (!saved) return;
    setBusy(true);
    try {
      setError("");
      const result = await apiFetch<{ factIds: string[]; idempotent: boolean }>(
        `/api/career/drafts/${draftId}/commit`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ idempotencyKey: saved.idempotencyKey }),
        },
      );
      setMessage(result.idempotent
        ? "这份草稿此前已入库，本次提交未重复写入。"
        : `已入库 ${result.factIds.length} 条职业事实。`);
      await load();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "提交失败");
    } finally {
      setBusy(false);
    }
  }

  async function abandon() {
    setBusy(true);
    try {
      setError("");
      await apiFetch(`/api/career/drafts/${draftId}`, { method: "DELETE" });
      setMessage("草稿已放弃。");
      await load();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "放弃草稿失败");
    } finally {
      setBusy(false);
    }
  }

  if (!draft) {
    return (
      <Card>
        <CardContent className="p-6 text-sm text-muted-foreground">
          {error || "正在加载草稿…"}
        </CardContent>
      </Card>
    );
  }

  const readOnly = draft.status === "COMMITTED" || draft.status === "ABANDONED";
  const pending = pendingFieldCount(items);

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">草稿确认</CardTitle>
          <Badge variant={draft.status === "COMMITTED" ? "default" : "secondary"}>
            {DRAFT_STATUS_LABELS[draft.status] ?? draft.status}
          </Badge>
        </div>
        <p className="mt-1 whitespace-pre-wrap rounded-md border bg-muted/40 p-2 text-xs text-muted-foreground">
          原文：{draft.sourceText}
        </p>
      </CardHeader>

      <CardContent className="space-y-4">
        {(message || error) && (
          <div className={`rounded-lg border px-3 py-2 text-sm ${error ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-primary/30 bg-primary/10"}`}>
            {error || message}
          </div>
        )}

        <MissingFieldsPanel items={items} missingFields={missingFields} questions={questions} />

        <ConflictCompare
          conflicts={conflicts}
          disabled={readOnly || busy}
          onReviseExisting={(conflict) => {
            const target = itemForConflict(items, conflict);
            if (!target) return;
            updateItem(target.tempId, (item) => ({ ...item, targetFactId: conflict.factId }));
            setMessage("已选择修订已有经历，保存后冲突即视为已解决。");
          }}
          onKeepExisting={(conflict) => {
            const target = itemForConflict(items, conflict);
            if (!target) return;
            setItems((current) => current.filter((item) => item.tempId !== target.tempId));
            setDirty(true);
            setMessage("已移除这条草稿，保存后不会写入重复经历。");
          }}
        />

        {items.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">草稿里没有待入库的经历。</p>
        ) : items.map((item) => (
          <div key={item.tempId} className="space-y-3 rounded-lg border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-medium">{FACT_KIND_LABELS[item.kind]}</p>
                {item.targetFactId ? (
                  <p className="text-xs text-muted-foreground">将修订已有经历（不会新建重复事实）</p>
                ) : null}
                {item.duplicateOf ? (
                  <p className="text-xs text-destructive">与已有经历重复，请选择保留哪个版本。</p>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={readOnly || busy}
                  onClick={() => updateItem(item.tempId, confirmAllFields)}
                >
                  <CheckCheck className="mr-1 h-3.5 w-3.5" /> 全部确认
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={readOnly || busy}
                  onClick={() => updateItem(item.tempId, addHighlight)}
                >
                  <Plus className="mr-1 h-3.5 w-3.5" /> 添加亮点
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={readOnly || busy}
                  onClick={() => {
                    setItems((current) => current.filter((candidate) => candidate.tempId !== item.tempId));
                    setDirty(true);
                  }}
                >
                  <Trash2 className="mr-1 h-3.5 w-3.5" /> 移除这条经历
                </Button>
              </div>
            </div>

            <div className="space-y-2">
              {item.fields.map((field) => (
                <FactFieldRow
                  key={field.path}
                  kind={item.kind}
                  field={field}
                  disabled={readOnly || busy}
                  onValueChange={(value) => updateItem(item.tempId, (current) => setDraftFieldValue(current, field.path, value))}
                  onStatusChange={(status) => updateItem(item.tempId, (current) => setDraftFieldStatus(current, field.path, status))}
                />
              ))}
            </div>

            {item.fields.some((field) => field.path.startsWith("/highlights/")) ? (
              <div className="flex flex-wrap gap-2">
                {item.fields.filter((field) => field.path.startsWith("/highlights/")).map((field) => (
                  <Button
                    key={field.path}
                    size="sm"
                    variant="ghost"
                    disabled={readOnly || busy}
                    onClick={() => updateItem(item.tempId, (current) => removePointer(current, field.path))}
                  >
                    删除亮点 {Number(field.path.split("/")[2]) + 1}
                  </Button>
                ))}
              </div>
            ) : null}
          </div>
        ))}

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" disabled={busy || readOnly || !dirty} onClick={() => void save()}>
            <Save className="mr-1 h-3.5 w-3.5" /> 保存草稿
          </Button>
          <Button size="sm" disabled={busy || readOnly || items.length === 0} onClick={() => void commit()}>
            <Send className="mr-1 h-3.5 w-3.5" /> 确认入库
          </Button>
          <Button size="sm" variant="ghost" disabled={busy || readOnly} onClick={() => void abandon()}>
            放弃草稿
          </Button>
          <span className="text-xs text-muted-foreground">
            {readOnly ? "草稿已结束，不能再修改。" : `还有 ${pending} 个字段未确认；未全部确认时整批拒绝入库。`}
          </span>
        </div>
      </CardContent>
    </Card>
  );
}
