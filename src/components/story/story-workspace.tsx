"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy, RefreshCw, Sparkles } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { COLLECTOR_CHAT_DESTINATIONS, COLLECTOR_PROMPT } from "@/lib/career/collector-prompt";
import { FACT_KIND_LABELS, type CareerFactKind } from "@/lib/career/fact-schema";

import { DraftReview } from "./draft-review";
import { DRAFT_STATUS_LABELS, type DraftRecord, type DraftSummary } from "./draft-utils";

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `请求失败（${response.status}）`);
  return payload as T;
}

export function StoryWorkspace() {
  const [drafts, setDrafts] = useState<DraftSummary[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [sourceText, setSourceText] = useState("");
  const [kindHint, setKindHint] = useState<CareerFactKind | "">("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const loadDrafts = useCallback(async () => {
    try {
      const payload = await apiFetch<{ drafts: DraftSummary[] }>("/api/career/drafts");
      setDrafts(payload.drafts);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载草稿列表失败");
    }
  }, []);

  useEffect(() => {
    void loadDrafts();
  }, [loadDrafts]);

  async function copyCollectorPrompt() {
    try {
      await navigator.clipboard.writeText(COLLECTOR_PROMPT);
      setCopied(true);
      setError("");
      setMessage("已复制采集提示词。打开你常用的 AI，粘贴后用语音或文字聊；聊完把带【经历】的那段贴回下面，生成待确认草稿。");
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setError("复制失败，请检查浏览器剪贴板权限后重试。");
    }
  }

  async function openCollectorChat(url: string) {
    await copyCollectorPrompt();
    window.open(url, "_blank", "noopener,noreferrer");
  }

  async function createDraft() {
    if (!sourceText.trim()) return;
    setBusy(true);
    try {
      setError("");
      setMessage("");
      const payload = await apiFetch<{ draft: DraftRecord; message: string }>("/api/career/drafts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceText,
          sourceType: "USER_NARRATION",
          ...(kindHint ? { kindHint } : {}),
        }),
      });
      setSourceText("");
      setMessage(payload.message || "已生成草稿，请逐字段确认后入库。");
      await loadDrafts();
      setSelectedId(payload.draft.id);
    } catch (err) {
      // AI 不可用时不产草稿、不写库（MIGRATION_PLAN.md §4.6 #9）。
      setError(err instanceof Error ? err.message : "生成草稿失败");
    } finally {
      setBusy(false);
    }
  }

  const awaiting = drafts.filter((draft) => draft.status !== "COMMITTED" && draft.status !== "ABANDONED");

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">经历采集（Career Storyteller）</CardTitle>
          <p className="text-sm text-muted-foreground">
            先复制这一份采集提示词，去你自己的 AI 里语音或文字聊。聊完把整理稿贴回来，会先生成待确认草稿，不会直接写入职业画像。
          </p>
        </CardHeader>
        <CardContent className="space-y-3">
          {(message || error) && (
            <div className={`rounded-lg border px-3 py-2 text-sm ${error ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-primary/30 bg-primary/10"}`}>
              {error || message}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" onClick={() => void copyCollectorPrompt()}>
              {copied ? <Check className="mr-1.5 h-4 w-4" /> : <Copy className="mr-1.5 h-4 w-4" />}
              {copied ? "已复制提示词" : "复制采集提示词"}
            </Button>
            {COLLECTOR_CHAT_DESTINATIONS.map((destination) => (
              <Button
                key={destination.id}
                size="sm"
                variant="outline"
                onClick={() => void openCollectorChat(destination.url)}
              >
                {destination.label}
              </Button>
            ))}
          </div>
          <Textarea
            rows={8}
            value={sourceText}
            onChange={(event) => setSourceText(event.target.value)}
            placeholder="把外部 AI 整理好的【经历】清单贴在这里。也可以直接口述：2024年3月到2024年9月在腾讯做产品经理实习……"
          />
          <div className="flex flex-wrap items-center gap-2">
            <select
              className="rounded-md border bg-background px-2 py-1 text-sm"
              value={kindHint}
              onChange={(event) => setKindHint(event.target.value as CareerFactKind | "")}
              aria-label="经历类型提示"
            >
              <option value="">自动判断类型</option>
              {(Object.keys(FACT_KIND_LABELS) as CareerFactKind[]).map((kind) => (
                <option key={kind} value={kind}>{FACT_KIND_LABELS[kind]}</option>
              ))}
            </select>
            <Button size="sm" disabled={busy || !sourceText.trim()} onClick={() => void createDraft()}>
              <Sparkles className="mr-1.5 h-4 w-4" /> 生成草稿
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void loadDrafts()}>
              <RefreshCw className="mr-1.5 h-4 w-4" /> 刷新
            </Button>
            <span className="text-xs text-muted-foreground">待确认草稿：{awaiting.length} 份</span>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">草稿列表</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {drafts.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">还没有草稿。</p>
          ) : drafts.map((draft) => (
            <button
              key={draft.id}
              type="button"
              onClick={() => setSelectedId(draft.id)}
              className={`w-full rounded-lg border p-3 text-left transition hover:bg-accent/50 ${selectedId === draft.id ? "border-primary bg-accent/40" : ""}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-sm">{draft.sourceText.slice(0, 40)}</span>
                <Badge variant={draft.status === "COMMITTED" ? "default" : "secondary"}>
                  {DRAFT_STATUS_LABELS[draft.status] ?? draft.status}
                </Badge>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {new Date(draft.updatedAt).toLocaleString("zh-CN")}
                {draft.missingFields.length > 0 ? ` · 缺 ${draft.missingFields.length} 个必填字段` : ""}
                {draft.conflicts.length > 0 ? ` · ${draft.conflicts.length} 项冲突` : ""}
              </p>
            </button>
          ))}
        </CardContent>
      </Card>

      {selectedId ? <DraftReview draftId={selectedId} onChanged={() => void loadDrafts()} /> : null}
    </div>
  );
}
