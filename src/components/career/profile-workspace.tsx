"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, Plus, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  FACT_FORM_FIELDS,
  FACT_KIND_LABELS,
  FACT_STATUS_LABELS,
  FIELD_STATUS_LABELS,
  type CareerFactKind,
  type CareerFieldStatus,
} from "@/lib/career/fact-schema";
import { getPointerValue, REQUIRED_FIELDS_BY_KIND } from "@/lib/career/fact-schema";
import { StoryWorkspace } from "@/components/story/story-workspace";
import { EncouragementNote } from "@/components/shared/encouragement-note";

type FactSummary = {
  id: string;
  kind: CareerFactKind;
  status: string;
  title: string;
  data: Record<string, unknown>;
  identityKey: string;
  startDate: string;
  endDate: string;
  updatedAt: string;
  fields: Array<{ id: string; path: string; status: CareerFieldStatus; value: unknown; note: string }>;
  sources: Array<{ id: string; type: string; refType: string; refId: string; quote: string; capturedAt: string }>;
  versions: Array<{ id: string; version: number; status: string; changeReason: string; actor: string; createdAt: string }>;
};

type Overview = {
  summary: { totalFacts: number; confirmedFacts: number; pendingFacts: number; disputedFacts: number; revokedFacts: number };
  facts: { records: FactSummary[]; total: number };
  evidences: Array<{ id: string; kind: string; title: string; url: string; description: string }>;
  preferences: Array<{ id: string; category: string; value: string; status: string; priority: number }>;
  growth: Array<{ id: string; occurredAt: string; kind: string; title: string; content: string; status: string }>;
};

type Tab = "facts" | "story" | "evidences" | "preferences" | "growth";

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `请求失败（${response.status}）`);
  return payload as T;
}

function statusVariant(status: string): "default" | "secondary" | "destructive" | "outline" {
  if (status === "CONFIRMED" || status === "USER_EDITED") return "default";
  if (status === "DISPUTED" || status === "REJECTED" || status === "REVOKED") return "destructive";
  return "secondary";
}

export function ProfileWorkspace() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [detail, setDetail] = useState<FactSummary | null>(null);
  const [tab, setTab] = useState<Tab>("facts");
  const [kindFilter, setKindFilter] = useState<string>("");
  const [versions, setVersions] = useState<Array<{ id: string; name: string; updatedAt: string }>>([]);
  const [importVersionId, setImportVersionId] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [newKind, setNewKind] = useState<CareerFactKind>("WORK");
  const [formValues, setFormValues] = useState<Record<string, string>>({});

  const loadOverview = useCallback(async () => {
    try {
      setError("");
      const data = await apiFetch<Overview>("/api/career/profile");
      setOverview(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载画像失败");
    }
  }, []);

  const loadDetail = useCallback(async (id: string) => {
    try {
      const result = await apiFetch<{ fact: FactSummary }>(`/api/career/facts/${id}`);
      setDetail(result.fact);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载经历详情失败");
    }
  }, []);

  const loadSources = useCallback(async () => {
    try {
      const result = await apiFetch<{ versions: Array<{ id: string; name: string; updatedAt: string }> }>("/api/career/import");
      setVersions(result.versions);
      setImportVersionId(result.versions[0]?.id ?? "");
    } catch {
      // Import source list is optional.
    }
  }, []);

  useEffect(() => {
    void loadOverview();
    void loadSources();
  }, [loadOverview, loadSources]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      await action();
      await loadOverview();
      if (detail) await loadDetail(detail.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }

  async function handleImport() {
    await run(async () => {
      const result = await apiFetch<{ created: number; skipped: number; total: number }>("/api/career/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resumeVersionId: importVersionId || undefined }),
      });
      setMessage(`已导入 ${result.created} 条待确认事实，跳过 ${result.skipped} 条重复项。所有导入内容均为「待确认」，需要你逐项核对。`);
    });
  }

  async function handleCreate() {
    await run(async () => {
      const data: Record<string, unknown> = { kind: newKind };
      for (const field of FACT_FORM_FIELDS[newKind]) {
        const raw = (formValues[field.key] ?? "").trim();
        if (!raw) continue;
        if (field.key === "highlights") data[field.key] = raw.split("\n").map((line) => line.trim()).filter(Boolean);
        else data[field.key] = raw;
      }
      const missing = REQUIRED_FIELDS_BY_KIND[newKind].filter((path) => {
        const key = path.slice(1);
        const value = data[key];
        return value === undefined || (typeof value === "string" && !value.trim());
      });
      if (missing.length) throw new Error(`请填写必填字段：${missing.map((p) => p.slice(1)).join("、")}`);
      await apiFetch("/api/career/facts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: newKind, data, status: "PENDING", source: { type: "MANUAL_ENTRY" } }),
      });
      setFormValues({});
      setShowCreate(false);
      setMessage("已创建待确认事实，可在详情中逐字段确认。");
    });
  }

  async function setFieldStatus(path: string, status: CareerFieldStatus, value?: unknown) {
    if (!detail) return;
    await run(async () => {
      await apiFetch(`/api/career/facts/${detail.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedUpdatedAt: detail.updatedAt,
          fields: [{ path, status, ...(value !== undefined ? { value } : {}) }],
        }),
      });
    });
  }

  const summary = overview?.summary;
  const filteredFacts = (overview?.facts.records ?? []).filter((fact) => !kindFilter || fact.kind === kindFilter);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight">职业画像</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          单一事实来源：未确认的信息不会成为正式职业事实，编辑简历也不会覆盖这里的原始经历。
        </p>
        <EncouragementNote
          scene={summary && summary.confirmedFacts > 0 ? "profileComplete" : "createResume"}
          seed={summary?.confirmedFacts ?? 0}
          className="mt-2"
        />
      </div>

      {(message || error) && (
        <div className={`rounded-lg border px-4 py-3 text-sm ${error ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-primary/30 bg-primary/10 text-foreground"}`}>
          {error || message}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {[
          { label: "全部经历", value: summary?.totalFacts ?? 0 },
          { label: "已确认", value: summary?.confirmedFacts ?? 0 },
          { label: "待确认", value: summary?.pendingFacts ?? 0 },
          { label: "有冲突", value: summary?.disputedFacts ?? 0 },
          { label: "已撤回", value: summary?.revokedFacts ?? 0 },
        ].map((item) => (
          <Card key={item.label}>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">{item.label}</p>
              <p className="mt-1 text-2xl font-semibold">{item.value}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => void loadOverview()} disabled={busy}>
          <RefreshCw className="mr-1.5 h-4 w-4" /> 刷新
        </Button>
        <Button variant="outline" size="sm" onClick={() => setShowCreate((v) => !v)}>
          <Plus className="mr-1.5 h-4 w-4" /> 手工录入
        </Button>
        <div className="flex items-center gap-2 rounded-lg border bg-card px-2 py-1">
          <Download className="h-4 w-4 text-muted-foreground" />
          <select
            className="bg-transparent text-sm outline-none"
            value={importVersionId}
            onChange={(e) => setImportVersionId(e.target.value)}
            aria-label="选择要导入的简历版本"
          >
            {versions.length === 0 ? <option value="">暂无基础简历</option> : null}
            {versions.map((version) => (
              <option key={version.id} value={version.id}>{version.name}</option>
            ))}
          </select>
          <Button size="sm" variant="secondary" onClick={() => void handleImport()} disabled={busy || versions.length === 0}>
            从简历导入
          </Button>
        </div>
      </div>

      {showCreate && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">手工录入新经历（默认待确认）</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {(Object.keys(FACT_KIND_LABELS) as CareerFactKind[]).map((kind) => (
                <Button key={kind} size="sm" variant={newKind === kind ? "default" : "outline"} onClick={() => setNewKind(kind)}>
                  {FACT_KIND_LABELS[kind]}
                </Button>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {FACT_FORM_FIELDS[newKind].map((field) => (
                <div key={field.key} className={field.multiline ? "sm:col-span-2" : ""}>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    {field.label}{REQUIRED_FIELDS_BY_KIND[newKind].includes(`/${field.key}`) ? " *" : ""}
                  </label>
                  {field.multiline ? (
                    <Textarea
                      rows={3}
                      value={formValues[field.key] ?? ""}
                      onChange={(e) => setFormValues((prev) => ({ ...prev, [field.key]: e.target.value }))}
                    />
                  ) : (
                    <Input
                      value={formValues[field.key] ?? ""}
                      onChange={(e) => setFormValues((prev) => ({ ...prev, [field.key]: e.target.value }))}
                    />
                  )}
                </div>
              ))}
            </div>
            <Button size="sm" onClick={() => void handleCreate()} disabled={busy}>保存为待确认事实</Button>
          </CardContent>
        </Card>
      )}

      <div className="flex gap-2 border-b">
        {([
          ["facts", "经历事实"],
          ["story", "经历采集"],
          ["evidences", "作品与证据"],
          ["preferences", "职业偏好"],
          ["growth", "成长记录"],
        ] as Array<[Tab, string]>).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`border-b-2 px-3 py-2 text-sm font-medium transition ${tab === key ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "story" && <StoryWorkspace />}

      {tab === "facts" && (
        <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-base">经历列表</CardTitle>
                <select className="rounded-md border bg-background px-2 py-1 text-xs" value={kindFilter} onChange={(e) => setKindFilter(e.target.value)}>
                  <option value="">全部类型</option>
                  {(Object.keys(FACT_KIND_LABELS) as CareerFactKind[]).map((kind) => (
                    <option key={kind} value={kind}>{FACT_KIND_LABELS[kind]}</option>
                  ))}
                </select>
              </div>
            </CardHeader>
            <CardContent className="space-y-2">
              {filteredFacts.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">还没有经历事实，可以从简历导入或手工录入。</p>
              ) : filteredFacts.map((fact) => (
                <button
                  key={fact.id}
                  type="button"
                  onClick={() => void loadDetail(fact.id)}
                  className={`w-full rounded-lg border p-3 text-left transition hover:bg-accent/50 ${detail?.id === fact.id ? "border-primary bg-accent/40" : ""}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium">{fact.title || FACT_KIND_LABELS[fact.kind]}</span>
                    <Badge variant={statusVariant(fact.status)}>{FACT_STATUS_LABELS[fact.status as keyof typeof FACT_STATUS_LABELS] ?? fact.status}</Badge>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {FACT_KIND_LABELS[fact.kind]} · {[fact.startDate, fact.endDate].filter(Boolean).join(" ~ ") || "未填时间"}
                  </p>
                </button>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">{detail ? "经历详情与逐字段确认" : "选择一条经历查看详情"}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {!detail ? (
                <p className="py-8 text-center text-sm text-muted-foreground">点击左侧任意经历，查看字段确认状态、来源原文与版本历史。</p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-medium">{detail.title || FACT_KIND_LABELS[detail.kind]}</p>
                      <p className="text-xs text-muted-foreground">{FACT_KIND_LABELS[detail.kind]} · 版本 v{detail.versions[0]?.version ?? 1}</p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy || detail.status === "REVOKED"}
                      onClick={() => void run(async () => {
                        await apiFetch(`/api/career/facts/${detail.id}/revoke`, {
                          method: "POST", headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ expectedUpdatedAt: detail.updatedAt }),
                        });
                      })}
                    >
                      <Trash2 className="mr-1.5 h-4 w-4" /> 撤回
                    </Button>
                  </div>

                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-muted-foreground">字段级确认</p>
                    {detail.fields.map((field) => {
                      const value = getPointerValue(detail.data, field.path);
                      const display = Array.isArray(value) ? value.join(" / ") : String(value ?? "");
                      return (
                        <div key={field.id} className="rounded-lg border p-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-xs text-muted-foreground">{field.path}</span>
                            <Badge variant={statusVariant(field.status)}>{FIELD_STATUS_LABELS[field.status]}</Badge>
                          </div>
                          <p className="mt-1 whitespace-pre-wrap text-sm">{display || "（空）"}</p>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {field.status !== "CONFIRMED" && field.status !== "USER_EDITED" && (
                              <Button size="sm" variant="outline" disabled={busy} onClick={() => void setFieldStatus(field.path, "CONFIRMED")}>
                                <ShieldCheck className="mr-1 h-3.5 w-3.5" /> 确认
                              </Button>
                            )}
                            {field.status !== "REJECTED" && (
                              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void setFieldStatus(field.path, "REJECTED")}>
                                否认
                              </Button>
                            )}
                            <Button size="sm" variant="ghost" disabled={busy} onClick={() => {
                              const next = window.prompt(`修订 ${field.path}`, display);
                              if (next !== null) void setFieldStatus(field.path, "USER_EDITED", Array.isArray(value) ? next.split("\n").map((s) => s.trim()).filter(Boolean) : next);
                            }}>
                              修订
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-muted-foreground">来源与原文摘录</p>
                    {detail.sources.map((source) => (
                      <div key={source.id} className="rounded-lg border bg-muted/30 p-3 text-xs">
                        <div className="flex justify-between">
                          <span className="font-medium">{source.type}</span>
                          <span className="text-muted-foreground">{source.refType} {source.refId}</span>
                        </div>
                        {source.quote && <pre className="mt-2 overflow-x-auto whitespace-pre-wrap font-mono text-[11px]">{source.quote}</pre>}
                      </div>
                    ))}
                  </div>

                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-muted-foreground">版本历史</p>
                    {detail.versions.map((version) => (
                      <div key={version.id} className="flex items-center justify-between rounded-lg border px-3 py-2 text-xs">
                        <span>v{version.version} · {version.changeReason} · {version.status}</span>
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(async () => {
                          await apiFetch(`/api/career/facts/${detail.id}/versions`, {
                            method: "POST", headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ version: version.version }),
                          });
                        })}>恢复此版本</Button>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {tab === "evidences" && (
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">作品与证据</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {(overview?.evidences ?? []).length === 0 ? <p className="text-sm text-muted-foreground">暂无证据记录。</p> : (
              overview?.evidences.map((item) => (
                <div key={item.id} className="rounded-lg border p-3 text-sm">
                  <p className="font-medium">{item.title || item.kind}</p>
                  {item.url && <p className="text-xs text-primary">{item.url}</p>}
                  {item.description && <p className="mt-1 text-xs text-muted-foreground">{item.description}</p>}
                </div>
              ))
            )}
            <EvidenceForm onCreated={() => void loadOverview()} />
          </CardContent>
        </Card>
      )}

      {tab === "preferences" && (
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">职业偏好</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {(overview?.preferences ?? []).length === 0 ? <p className="text-sm text-muted-foreground">暂无偏好记录。</p> : (
              overview?.preferences.map((item) => (
                <div key={item.id} className="flex items-center justify-between rounded-lg border px-3 py-2 text-sm">
                  <span>{item.category}：{item.value}</span>
                  <Badge variant={statusVariant(item.status)}>{FIELD_STATUS_LABELS[item.status as keyof typeof FIELD_STATUS_LABELS] ?? item.status}</Badge>
                </div>
              ))
            )}
            <PreferenceForm onCreated={() => void loadOverview()} />
          </CardContent>
        </Card>
      )}

      {tab === "growth" && (
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">成长记录</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {(overview?.growth ?? []).length === 0 ? <p className="text-sm text-muted-foreground">暂无成长记录。</p> : (
              overview?.growth.map((item) => (
                <div key={item.id} className="rounded-lg border p-3 text-sm">
                  <p className="font-medium">{item.title}</p>
                  <p className="text-xs text-muted-foreground">{item.occurredAt} · {item.kind}</p>
                  {item.content && <p className="mt-1 text-xs">{item.content}</p>}
                </div>
              ))
            )}
            <GrowthForm onCreated={() => void loadOverview()} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function EvidenceForm({ onCreated }: { onCreated: () => void }) {
  const [kind, setKind] = useState("LINK");
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await apiFetch("/api/career/evidences", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, title, url, description }),
      });
      setTitle(""); setUrl(""); setDescription("");
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    }
  }
  return (
    <form onSubmit={submit} className="grid gap-2 border-t pt-3 sm:grid-cols-4">
      <select className="rounded-md border bg-background px-2 py-1.5 text-sm" value={kind} onChange={(e) => setKind(e.target.value)}>
        {["LINK", "FILE", "CERTIFICATE", "DESCRIPTION", "REFERENCE"].map((item) => <option key={item}>{item}</option>)}
      </select>
      <Input placeholder="标题" value={title} onChange={(e) => setTitle(e.target.value)} />
      <Input placeholder="链接或相对路径" value={url} onChange={(e) => setUrl(e.target.value)} />
      <Button type="submit" size="sm">添加证据</Button>
      <Input className="sm:col-span-4" placeholder="说明（可选）" value={description} onChange={(e) => setDescription(e.target.value)} />
      {error && <p className="text-xs text-destructive sm:col-span-4">{error}</p>}
    </form>
  );
}

function PreferenceForm({ onCreated }: { onCreated: () => void }) {
  const [category, setCategory] = useState("role");
  const [value, setValue] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!value.trim()) return;
    await apiFetch("/api/career/preferences", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category, value: value.trim(), status: "PENDING" }),
    });
    setValue("");
    onCreated();
  }
  return (
    <form onSubmit={submit} className="flex flex-wrap gap-2 border-t pt-3">
      <select className="rounded-md border bg-background px-2 py-1.5 text-sm" value={category} onChange={(e) => setCategory(e.target.value)}>
        {["role", "city", "industry", "company-type", "salary", "availability", "growth"].map((item) => <option key={item}>{item}</option>)}
      </select>
      <Input className="max-w-xs" placeholder="偏好内容（默认待确认）" value={value} onChange={(e) => setValue(e.target.value)} />
      <Button type="submit" size="sm">添加偏好</Button>
    </form>
  );
}

function GrowthForm({ onCreated }: { onCreated: () => void }) {
  const [occurredAt, setOccurredAt] = useState("");
  const [kind, setKind] = useState("milestone");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!occurredAt.trim() || !title.trim()) return;
    await apiFetch("/api/career/growth", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ occurredAt: occurredAt.trim(), kind, title: title.trim(), content, status: "PENDING" }),
    });
    setOccurredAt(""); setTitle(""); setContent("");
    onCreated();
  }
  return (
    <form onSubmit={submit} className="grid gap-2 border-t pt-3 sm:grid-cols-4">
      <Input placeholder="时间，如 2026 年 3 月" value={occurredAt} onChange={(e) => setOccurredAt(e.target.value)} />
      <select className="rounded-md border bg-background px-2 py-1.5 text-sm" value={kind} onChange={(e) => setKind(e.target.value)}>
        {["milestone", "learning", "feedback", "goal", "reflection"].map((item) => <option key={item}>{item}</option>)}
      </select>
      <Input placeholder="标题" value={title} onChange={(e) => setTitle(e.target.value)} />
      <Button type="submit" size="sm">添加成长记录</Button>
      <Input className="sm:col-span-4" placeholder="详细说明（可选）" value={content} onChange={(e) => setContent(e.target.value)} />
    </form>
  );
}
