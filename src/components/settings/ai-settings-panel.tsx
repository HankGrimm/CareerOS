"use client";

import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { KeyRound, PlugZap, Radar, RefreshCw, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  AI_PROVIDER_GROUPS,
  AI_PROVIDERS,
  DEFAULT_AI_PROVIDER_ID,
  getAiProvider,
  getDefaultAiModel,
  providerRequiresApiKey,
} from "@/lib/ai/provider-registry";
import { AI_THINKING_MODES, type AiRelayMode, type AiThinkingMode, type RedactedAiSettings } from "@/lib/ai/settings";
import {
  detectGatewayProtocol,
  fetchGatewayModels,
  GATEWAY_PROTOCOLS,
  gatewayProtocolLabel,
  isSupportedGatewayProtocol,
  type GatewayProtocol,
} from "@/lib/ai/gateway-probe";
import { callLocalUpstream, clearLocalAiKey, normalizeLocalBaseUrl, previewLocalAiKey, readLocalAiKey, saveLocalAiKey } from "@/lib/ai/local-relay-client";
import type { RelayTaskSpec } from "@/lib/ai/relay-types";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";

type AiSettingsPanelProps = {
  settings: RedactedAiSettings | null;
  agentAssistantVisible: boolean;
  onSettingsChange: (settings: RedactedAiSettings) => void;
  onAgentAssistantVisibleChange: (visible: boolean) => void;
  onStatus: (message: string) => void;
};

type SettingsResponse = {
  settings: RedactedAiSettings;
  result?: {
    source: "ai" | "fallback";
    message: string;
    data: { ok: boolean };
  };
};

type ErrorResponse = { message?: string };

type AiSettingsRequestPayload = {
  aiProvider: string;
  aiModel: string;
  aiBaseUrl: string;
  aiApiKey: string;
  clearApiKey?: boolean;
  aiEnabled: boolean;
  aiTemperature: number;
  aiTopP: number;
  aiMaxOutputTokens: number;
  aiThinking: AiThinkingMode;
  aiExtraBody: string;
  aiRelayMode?: AiRelayMode;
};

const CUSTOM_MODEL_VALUE = "__custom_model__";
const DEFAULT_PROVIDER = getAiProvider(DEFAULT_AI_PROVIDER_ID);

const DEFAULT_SETTINGS: RedactedAiSettings = {
  aiProvider: DEFAULT_PROVIDER.id,
  aiModel: getDefaultAiModel(DEFAULT_PROVIDER.id),
  aiBaseUrl: DEFAULT_PROVIDER.baseUrl,
  aiEnabled: true,
  aiTemperature: 0.3,
  aiTopP: 1,
  aiMaxOutputTokens: 0,
  aiThinking: "auto",
  aiExtraBody: "",
  aiRelayMode: "SERVER",
  aiLastTestedAt: null,
  aiLastTestStatus: "untested",
  hasApiKey: false,
  apiKeyPreview: "",
  requiresApiKey: true,
};

export function AiSettingsPanel({
  settings,
  agentAssistantVisible,
  onSettingsChange,
  onAgentAssistantVisibleChange,
  onStatus,
}: AiSettingsPanelProps) {
  const t = useTranslations("settings.ai");
  const initial = settings ?? DEFAULT_SETTINGS;
  const initialProvider = getAiProvider(initial.aiProvider);
  const initialModel = initial.aiModel || initialProvider.defaultModel;
  const [providerId, setProviderId] = useState(initial.aiProvider);
  const provider = getAiProvider(providerId);
  const [model, setModel] = useState(initialModel);
  const [baseUrl, setBaseUrl] = useState(initial.aiBaseUrl || initialProvider.baseUrl);
  const [apiKey, setApiKey] = useState("");
  const [temperature, setTemperature] = useState(String(initial.aiTemperature));
  const [topP, setTopP] = useState(String(initial.aiTopP));
  const [maxOutputTokens, setMaxOutputTokens] = useState(String(initial.aiMaxOutputTokens));
  const [thinking, setThinking] = useState<AiThinkingMode>(initial.aiThinking);
  const [extraBody, setExtraBody] = useState(prettyExtraBody(initial.aiExtraBody));
  const [relayMode, setRelayMode] = useState<AiRelayMode>(initial.aiRelayMode ?? "SERVER");
  const relayUserId = initial.relayUserId ?? "default";
  const [localKeyPreview, setLocalKeyPreview] = useState(() => previewLocalAiKey(relayUserId));
  const [saved, setSaved] = useState(initial);
  const [status, setStatus] = useState("");
  const [customModel, setCustomModel] = useState(!initialProvider.models.includes(initialModel));
  const [isSaving, setIsSaving] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [protocol, setProtocol] = useState<GatewayProtocol>("openai-chat");
  const [remoteModels, setRemoteModels] = useState<string[]>([]);
  const [isProbing, setIsProbing] = useState(false);
  const [isFetchingModels, setIsFetchingModels] = useState(false);

  const groupedProviders = useMemo(
    () =>
      AI_PROVIDER_GROUPS.map((group) => ({
        ...group,
        providers: AI_PROVIDERS.filter((item) => item.group === group.id),
      })),
    [],
  );
  const requiresKey = providerRequiresApiKey(providerId);
  const canEditBaseUrl = Boolean(provider.baseUrlEditable);
  const listedModels = useMemo(
    () => [...new Set([...remoteModels, ...provider.models])],
    [provider.models, remoteModels],
  );
  const selectedModelValue = customModel || !listedModels.includes(model) ? CUSTOM_MODEL_VALUE : model;
  const apiKeyStatus = relayMode === "LOCAL"
    ? (localKeyPreview ? `本机已保存（${localKeyPreview}）` : "本机未保存 Key")
    : (saved.hasApiKey ? t("savedKey") : t("missingKey"));

  function buildSettingsPayload(clearApiKey: boolean): AiSettingsRequestPayload {
    const isLocal = relayMode === "LOCAL";
    return {
      aiProvider: providerId,
      aiModel: model,
      aiBaseUrl: baseUrl,
      aiApiKey: isLocal || clearApiKey ? "" : apiKey,
      clearApiKey: isLocal || clearApiKey,
      aiRelayMode: relayMode,
      aiEnabled: true,
      aiTemperature: Number(temperature),
      aiTopP: Number(topP),
      aiMaxOutputTokens: Number(maxOutputTokens),
      aiThinking: thinking,
      aiExtraBody: extraBody,
    };
  }

  function applyReturnedSettings(nextSettings: RedactedAiSettings) {
    setSaved(nextSettings);
    const nextProvider = getAiProvider(nextSettings.aiProvider);
    setProviderId(nextSettings.aiProvider);
    setModel(nextSettings.aiModel || nextProvider.defaultModel);
    setBaseUrl(nextSettings.aiBaseUrl || nextProvider.baseUrl);
    setApiKey("");
    setTemperature(String(nextSettings.aiTemperature));
    setTopP(String(nextSettings.aiTopP));
    setMaxOutputTokens(String(nextSettings.aiMaxOutputTokens));
    setThinking(nextSettings.aiThinking);
    setExtraBody(prettyExtraBody(nextSettings.aiExtraBody));
    setRelayMode(nextSettings.aiRelayMode ?? "SERVER");
    setLocalKeyPreview(previewLocalAiKey(nextSettings.relayUserId ?? relayUserId));
    setCustomModel(!nextProvider.models.includes(nextSettings.aiModel) && !remoteModels.includes(nextSettings.aiModel));
    onSettingsChange(nextSettings);
  }

  function currentLocalKey() {
    return apiKey.trim() || readLocalAiKey(relayUserId);
  }

  function applyFetchedModels(models: string[], source: string) {
    setRemoteModels(models);
    if (models.includes(model)) {
      setCustomModel(false);
    } else if (!customModel && models[0]) {
      setModel(models[0]);
      setCustomModel(false);
    }
    setStatus(`${source}：已获取 ${models.length} 个模型。CareerOS 当前按 OpenAI 兼容 /chat/completions 发请求。`);
  }

  function handleProviderChange(nextProviderId: string) {
    const nextProvider = getAiProvider(nextProviderId);
    setProviderId(nextProvider.id);
    setModel(nextProvider.defaultModel);
    setBaseUrl(nextProvider.baseUrl);
    setCustomModel(false);
    setStatus(t("selected", { provider: nextProvider.label }));
  }

  function handleModelSelect(value: string) {
    if (value === CUSTOM_MODEL_VALUE) {
      setCustomModel(true);
      return;
    }

    setCustomModel(false);
    setModel(value);
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await saveSettings({ clearApiKey: false });
  }

  async function saveSettings({ clearApiKey }: { clearApiKey: boolean }) {
    if (relayMode === "LOCAL" && clearApiKey) {
      clearLocalAiKey(relayUserId);
      setLocalKeyPreview("");
      setApiKey("");
      onStatus("已清除本机 API Key。");
      setStatus("已清除本机 API Key。");
      return;
    }

    setIsSaving(true);
    setStatus(clearApiKey ? t("deletingKey") : t("savingSettings"));
    try {
      if (relayMode === "LOCAL" && apiKey.trim()) {
        saveLocalAiKey(relayUserId, apiKey);
      }
      const response = await fetch("/api/settings/ai", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildSettingsPayload(clearApiKey)),
      });
      const payload = (await response.json()) as SettingsResponse | ErrorResponse;
      if (!response.ok) {
        throw new Error(getResponseMessage(payload, t("saveFailed")));
      }
      if (!("settings" in payload)) {
        throw new Error(getResponseMessage(payload, t("saveFailed")));
      }
      applyReturnedSettings(payload.settings);
      const message = relayMode === "LOCAL"
        ? "本机直连已保存：API Key 只存在当前浏览器，服务器不会保存。"
        : (clearApiKey ? t("keyDeleted") : t("settingsSaved"));
      onStatus(message);
      setStatus(message);
    } catch (error) {
      const message = error instanceof Error ? error.message : t("saveFailed");
      setStatus(message);
      onStatus(message);
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDetectProtocol() {
    setIsProbing(true);
    setStatus("正在检测协议…");
    try {
      const result = relayMode === "LOCAL"
        ? await detectGatewayProtocol({ baseUrl, apiKey: currentLocalKey() })
        : await postDetectProtocol();
      setProtocol(result.protocol);
      if (result.models.length) applyFetchedModels(result.models, "检测协议");
      setStatus(result.detail);
      onStatus(result.detail);
    } catch (error) {
      const message = error instanceof Error ? error.message : "检测协议失败。";
      setStatus(message);
      onStatus(message);
    } finally {
      setIsProbing(false);
    }
  }

  async function handleFetchModels() {
    setIsFetchingModels(true);
    setStatus("正在拉取模型列表…");
    try {
      if (relayMode === "LOCAL" && !currentLocalKey()) {
        throw new Error("请先填写本机 API Key，再拉取模型。");
      }
      let listed: { models: string[]; sourceUrl: string };
      if (relayMode === "LOCAL") {
        try {
          listed = await fetchGatewayModels({ baseUrl, apiKey: currentLocalKey() });
        } catch (browserError) {
          try {
            listed = await postFetchModels();
          } catch {
            throw browserError;
          }
        }
      } else {
        listed = await postFetchModels();
      }
      setProtocol("openai-chat");
      applyFetchedModels(listed.models, "拉取模型");
      onStatus(`已从 ${listed.sourceUrl} 获取 ${listed.models.length} 个模型。`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "拉取模型失败。";
      setStatus(message);
      onStatus(message);
    } finally {
      setIsFetchingModels(false);
    }
  }

  async function postDetectProtocol() {
    const payload = await postGatewayJson({ action: "detect", baseUrl });
    return {
      protocol: (payload.protocol ?? "openai-chat") as GatewayProtocol,
      supported: true,
      detail: payload.detail ?? "",
      models: payload.models ?? [],
      modelsUrl: payload.modelsUrl ?? payload.sourceUrl ?? "",
      chatUrl: "",
    };
  }

  async function postFetchModels() {
    const payload = await postGatewayJson({ action: "models", baseUrl });
    return { models: payload.models ?? [], sourceUrl: payload.sourceUrl ?? payload.modelsUrl ?? baseUrl, status: 200 };
  }

  async function postGatewayJson(body: { action: "detect" | "models"; baseUrl: string }) {
    const response = await fetch("/api/settings/ai/models", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const payload = (await response.json()) as {
      message?: string;
      protocol?: GatewayProtocol;
      detail?: string;
      models?: string[];
      sourceUrl?: string;
      modelsUrl?: string;
    };
    if (!response.ok) throw new Error(payload.message || "网关探测失败。");
    return payload;
  }

  async function handleTest() {
    setIsTesting(true);
    setStatus(t("testingConnection"));
    try {
      if (relayMode === "LOCAL") {
        if (apiKey.trim()) saveLocalAiKey(relayUserId, apiKey);
        const localKey = readLocalAiKey(relayUserId);
        if (!localKey) {
          throw new Error("请先填写本机 API Key，再测试连接（只保存在当前浏览器）。");
        }
        const saveResponse = await fetch("/api/settings/ai", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(buildSettingsPayload(false)),
        });
        const savePayload = (await saveResponse.json()) as SettingsResponse | ErrorResponse;
        if (!saveResponse.ok || !("settings" in savePayload)) {
          throw new Error(getResponseMessage(savePayload, t("saveFailed")));
        }
        applyReturnedSettings(savePayload.settings);

        // Test straight from the browser: no server relay polling, immediate CORS/HTTP feedback.
        let extras: Record<string, unknown> = {};
        try {
          const parsed = JSON.parse(extraBody || "{}") as unknown;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            extras = { ...(parsed as Record<string, unknown>) };
          }
        } catch {
          // Invalid Extra Body is already rejected on save.
        }
        if (thinking !== "auto" && !("thinking" in extras)) {
          extras.thinking = { type: thinking };
        }
        const testTask: RelayTaskSpec = {
          taskId: "local-connection-test",
          providerId,
          model,
          baseUrl: normalizeLocalBaseUrl(baseUrl),
          system: "你是连接测试助手。请只返回 JSON，不要 Markdown。",
          prompt: '返回 {"ok": true} 表示连接可用。',
          temperature: Number(temperature),
          extraBody: extras,
          timeoutMs: 20_000,
          createdAt: new Date().toISOString(),
        };
        const outcome = await callLocalUpstream(testTask, localKey);

        const recordResponse = await fetch("/api/settings/ai/test", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ localTestStatus: outcome.ok ? "success" : "failed" }),
        });
        if (recordResponse.ok) {
          const recordPayload = (await recordResponse.json()) as SettingsResponse | ErrorResponse;
          if ("settings" in recordPayload) applyReturnedSettings(recordPayload.settings);
        }

        const message = outcome.ok
          ? `本机直连成功：${model} 已响应（请求从你的浏览器直接发出）。`
          : `本机直连失败：${outcome.error}`;
        setStatus(message);
        onStatus(message);
        return;
      }
      const response = await fetch("/api/settings/ai/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildSettingsPayload(false)),
      });
      const payload = (await response.json()) as SettingsResponse | ErrorResponse;
      if (!response.ok) {
        throw new Error(getResponseMessage(payload, t("testFailed")));
      }
      if (!("settings" in payload)) {
        throw new Error(getResponseMessage(payload, t("testFailed")));
      }
      applyReturnedSettings(payload.settings);
      const message = payload.result?.message ?? t("testComplete");
      setStatus(message);
      onStatus(message);
    } catch (error) {
      const message = error instanceof Error ? error.message : t("testFailed");
      setStatus(message);
      onStatus(message);
    } finally {
      setIsTesting(false);
    }
  }

  return (
    <Card className="max-w-6xl rounded-lg">
      <CardContent className="flex flex-col gap-5 px-4 py-4 sm:px-5">
        <section className="flex flex-col gap-4">
          <div>
            <h3 className="text-base font-semibold">{t("title")}</h3>
          </div>

          <form id="ai-settings-form" onSubmit={handleSave} className="flex flex-col gap-5">
            <div className="flex flex-col gap-3 rounded-lg border border-line bg-surface-low px-4 py-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-medium">本机直连（浏览器发请求）</p>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">
                    打开后 API Key 只保存在当前浏览器。公网站点访问内网网关会被 Chrome 拦截（Private Network Access）；请在本机启动桥接后再测。
                  </p>
                </div>
                <Switch
                  id="ai-relay-mode"
                  checked={relayMode === "LOCAL"}
                  onCheckedChange={(checked) => {
                    const next: AiRelayMode = checked ? "LOCAL" : "SERVER";
                    setRelayMode(next);
                    setStatus(next === "LOCAL"
                      ? "已选择本机直连：填写 Key 后点保存，密钥只写入当前浏览器。"
                      : "已选择服务器转发：请填写并保存服务器密钥。");
                  }}
                />
              </div>
              {relayMode === "LOCAL" ? (
                <div className="rounded-md border border-dashed border-line bg-background px-3 py-2 text-xs leading-5 text-muted-foreground">
                  <p>本机桥接（内网模型必开）：下载后在本机执行，窗口保持打开。</p>
                  <pre className="mt-1 overflow-x-auto rounded bg-surface-low px-2 py-1 font-mono text-[11px] text-foreground">node local-ai-bridge.mjs</pre>
                  <p className="mt-2">
                    <a className="underline underline-offset-2" href="/local-ai-bridge.mjs" download="local-ai-bridge.mjs">
                      下载 local-ai-bridge.mjs
                    </a>
                    {" · "}监听 http://127.0.0.1:18787，CareerOS 会自动改走这座桥。
                  </p>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">当前模式：服务器转发（SERVER）</p>
              )}
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Provider" htmlFor="ai-provider">
                <Select value={providerId} onValueChange={(value) => value && handleProviderChange(value)}>
                  <SelectTrigger id="ai-provider" className="w-full">
                    <SelectValue placeholder={t("providerPlaceholder")} />
                  </SelectTrigger>
                  <SelectContent
                    side="bottom"
                    align="start"
                    alignItemWithTrigger={false}
                    collisionAvoidance={{ side: "none", align: "shift" }}
                    className="max-h-80"
                  >
                    {groupedProviders.map((group) => (
                      <SelectGroup key={group.id}>
                        <SelectLabel>{group.label}</SelectLabel>
                        {group.providers.map((item) => (
                          <SelectItem key={item.id} value={item.id}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    ))}
                  </SelectContent>
                </Select>
              </Field>

              <Field label={t("model")} htmlFor="ai-model-select">
                <Select value={selectedModelValue} onValueChange={(value) => value && handleModelSelect(value)}>
                  <SelectTrigger id="ai-model-select" className="w-full">
                    <SelectValue placeholder={t("modelPlaceholder")} />
                  </SelectTrigger>
                  <SelectContent
                    side="bottom"
                    align="start"
                    alignItemWithTrigger={false}
                    collisionAvoidance={{ side: "none", align: "shift" }}
                    className="max-h-80"
                  >
                    <SelectItem value={CUSTOM_MODEL_VALUE}>{t("customModel")}</SelectItem>
                    {listedModels.map((item) => (
                      <SelectItem key={item} value={item}>
                        {item}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {customModel && (
                  <Input
                    id="ai-model-custom"
                    value={model}
                    onChange={(event) => setModel(event.target.value)}
                    placeholder={t("customModelPlaceholder")}
                    className="mt-2"
                    required
                  />
                )}
              </Field>
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <div className="space-y-3">
                <Field
                  label="协议"
                  htmlFor="ai-protocol"
                  hint={isSupportedGatewayProtocol(protocol)
                    ? "CareerOS 当前只按 OpenAI 兼容发请求。OneAPI / New API / LiteLLM 请选这一项。"
                    : `${gatewayProtocolLabel(protocol)} 目前只能标记，不会用来发请求。请改回 OpenAI 兼容，或把上游切成 OpenAI 兼容接口。`}
                >
                  <Select value={protocol} onValueChange={(value) => value && setProtocol(value as GatewayProtocol)}>
                    <SelectTrigger id="ai-protocol" className="w-full">
                      <SelectValue placeholder="选择协议" />
                    </SelectTrigger>
                    <SelectContent side="bottom" align="start" alignItemWithTrigger={false}>
                      {GATEWAY_PROTOCOLS.map((item) => (
                        <SelectItem key={item.id} value={item.id}>
                          {item.label}
                          {item.id === "openai-chat" ? "（可用）" : "（暂不发请求）"}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field
                  label="Base URL"
                  htmlFor="ai-base-url"
                  hint={relayMode === "LOCAL" ? "OpenAI 兼容网关请填到 /v1（例如 https://oneapi-comate.baidu-int.com/v1）；只写域名会自动补 /v1。" : undefined}
                >
                  <Input
                    id="ai-base-url"
                    value={baseUrl}
                    onChange={(event) => setBaseUrl(event.target.value)}
                    disabled={!canEditBaseUrl}
                    placeholder="https://api.example.com/v1"
                    required
                  />
                </Field>
                {canEditBaseUrl ? (
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => void handleDetectProtocol()} disabled={isProbing || isFetchingModels || isTesting}>
                      <Radar className="h-4 w-4" />
                      {isProbing ? "检测中…" : "检测协议"}
                    </Button>
                    <Button type="button" variant="outline" size="sm" onClick={() => void handleFetchModels()} disabled={isProbing || isFetchingModels || isTesting}>
                      <RefreshCw className={`h-4 w-4 ${isFetchingModels ? "animate-spin" : ""}`} />
                      {isFetchingModels ? "拉取中…" : "拉取模型"}
                    </Button>
                  </div>
                ) : null}
              </div>

              <Field
                label={relayMode === "LOCAL" ? "本机 API Key（只存浏览器）" : (requiresKey ? t("apiKey") : t("apiKeyOptional"))}
                htmlFor="ai-api-key"
                hint={relayMode === "LOCAL" ? (localKeyPreview ? `本机已保存：${localKeyPreview}` : "本机尚未保存 Key") : undefined}
              >
                <Input
                  id="ai-api-key"
                  type="password"
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                  placeholder={relayMode === "LOCAL"
                    ? (localKeyPreview ? "输入新 Key 以替换本机密钥" : "输入本机 API Key")
                    : (saved.hasApiKey ? t("apiKeySavedPlaceholder") : t("apiKeyPlaceholder"))}
                  autoComplete="off"
                />
              </Field>
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <div className="flex items-center justify-between rounded-lg border border-line bg-surface-low px-4 py-3">
                <Label htmlFor="agent-assistant-visible" className="text-sm font-medium">
                  {t("showAgent")}
                </Label>
                <Switch
                  id="agent-assistant-visible"
                  checked={agentAssistantVisible}
                  onCheckedChange={onAgentAssistantVisibleChange}
                />
              </div>

              <Field label={t("temperature")} htmlFor="ai-temperature" hint={t("temperatureHint")}>
                <Input
                  id="ai-temperature"
                  type="number"
                  min={0}
                  max={2}
                  step={0.1}
                  value={temperature}
                  onChange={(event) => setTemperature(event.target.value)}
                />
              </Field>
            </div>

            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              <Field label={t("topP")} htmlFor="ai-top-p" hint={t("topPHint")}>
                <Input
                  id="ai-top-p"
                  type="number"
                  min={0}
                  max={1}
                  step={0.05}
                  value={topP}
                  onChange={(event) => setTopP(event.target.value)}
                />
              </Field>
              <Field label={t("maxOutputTokens")} htmlFor="ai-max-output" hint={t("maxOutputTokensHint")}>
                <Input
                  id="ai-max-output"
                  type="number"
                  min={0}
                  max={128000}
                  step={256}
                  value={maxOutputTokens}
                  onChange={(event) => setMaxOutputTokens(event.target.value)}
                />
              </Field>
              <Field label={t("thinking")} htmlFor="ai-thinking" hint={t("thinkingHint")}>
                <Select value={thinking} onValueChange={(value) => value && setThinking(value as AiThinkingMode)}>
                  <SelectTrigger id="ai-thinking" className="w-full">
                    <SelectValue placeholder={t("thinkingPlaceholder")} />
                  </SelectTrigger>
                  <SelectContent side="bottom" align="start" alignItemWithTrigger={false}>
                    {AI_THINKING_MODES.map((mode) => (
                      <SelectItem key={mode} value={mode}>
                        {t(`thinkingModes.${mode}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>

            <Field label={t("extraBody")} htmlFor="ai-extra-body" hint={t("extraBodyHint")}>
              <Textarea
                id="ai-extra-body"
                value={extraBody}
                onChange={(event) => setExtraBody(event.target.value)}
                placeholder='{"thinking":{"type":"disabled"}}'
                spellCheck={false}
                rows={5}
                className="min-h-28 font-mono text-sm"
              />
            </Field>
          </form>
        </section>

        {status ? <p className="rounded-lg bg-surface-low px-4 py-3 text-sm leading-6 text-muted-foreground">{status}</p> : null}

        <Separator />

        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <InfoTile label={t("runtime")} value={relayMode === "LOCAL" ? "浏览器本机直连" : "服务器转发"} />
          <InfoTile label={t("dataLocation")} value="SQLite" />
          <InfoTile label={t("keyStorage")} value={apiKeyStatus} />
          <InfoTile label={t("testStatus")} value={t(`status.${saved.aiLastTestStatus}`)} />
        </div>
      </CardContent>
      <CardFooter className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm font-medium text-muted-foreground">{apiKeyStatus}</p>
        <div className="flex flex-wrap justify-end gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={() => saveSettings({ clearApiKey: true })}
            disabled={isSaving || isTesting || (relayMode === "LOCAL" ? !localKeyPreview : !saved.hasApiKey)}
          >
            <Trash2 className="h-4 w-4" />
            {relayMode === "LOCAL" ? "清除本机 Key" : t("deleteKey")}
          </Button>
          <Button type="button" variant="outline" onClick={handleTest} disabled={isSaving || isTesting}>
            <PlugZap className="h-4 w-4" />
            {isTesting ? t("testing") : t("test")}
          </Button>
          <Button type="submit" form="ai-settings-form" disabled={isSaving || isTesting}>
            <KeyRound className="h-4 w-4" />
            {isSaving ? t("saving") : t("save")}
          </Button>
        </div>
      </CardFooter>
    </Card>
  );
}

function getResponseMessage(payload: SettingsResponse | ErrorResponse, fallback: string) {
  return "message" in payload && payload.message ? payload.message : fallback;
}

function InfoTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-line bg-surface-low p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-2 truncate text-sm font-semibold text-foreground">{value}</p>
    </div>
  );
}

function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint ? <p className="text-xs leading-5 text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function prettyExtraBody(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return "";
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return value;
  }
}
