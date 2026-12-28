"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

import { AiSettingsPanel } from "@/components/settings/ai-settings-panel";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useEncouragementMode, writeEncouragementMode } from "@/lib/encouragement-preference";
import type { RedactedAiSettings } from "@/lib/ai/settings";
import type { InitialData } from "@/components/app/types";

export function SettingsView({
  settings,
  aiSettings,
  agentAssistantVisible,
  onAiSettingsChange,
  onAgentAssistantVisibleChange,
  onClearSampleData,
  onResetData,
  onStatus,
}: {
  settings: InitialData["settings"];
  aiSettings: RedactedAiSettings | null;
  agentAssistantVisible: boolean;
  onAiSettingsChange: (settings: RedactedAiSettings) => void;
  onAgentAssistantVisibleChange: (visible: boolean) => void;
  onClearSampleData: () => Promise<void>;
  onResetData: () => Promise<void>;
  onStatus: (message: string) => void;
}) {
  const t = useTranslations("settings");
  const encouragementEnabled = useEncouragementMode();
  const [isClearingSampleData, setIsClearingSampleData] = useState(false);
  const [isResettingData, setIsResettingData] = useState(false);

  async function handleClearSampleData() {
    const confirmed = window.confirm(t("clearSampleConfirm"));
    if (!confirmed) return;

    setIsClearingSampleData(true);
    try {
      await onClearSampleData();
      onStatus(t("clearSampleSuccess"));
    } catch (error) {
      onStatus(error instanceof Error ? error.message : t("clearSampleFailed"));
    } finally {
      setIsClearingSampleData(false);
    }
  }

  async function handleResetData() {
    const confirmed = window.confirm(t("resetConfirm"));
    if (!confirmed) return;

    setIsResettingData(true);
    try {
      await onResetData();
    } catch (error) {
      onStatus(error instanceof Error ? error.message : t("resetFailed"));
    } finally {
      setIsResettingData(false);
    }
  }

  return (
    <div className="flex max-w-6xl flex-col gap-4">
      <AiSettingsPanel
        key={settings?.updatedAt ?? "empty-ai-settings"}
        settings={aiSettings}
        agentAssistantVisible={agentAssistantVisible}
        onSettingsChange={onAiSettingsChange}
        onAgentAssistantVisibleChange={onAgentAssistantVisibleChange}
        onStatus={onStatus}
      />
      <section className="rounded-lg border border-line bg-surface p-5 shadow-[0_18px_50px_rgba(49,48,48,0.05)]">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-base font-semibold">鼓励模式</h3>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
              打开后，在创建简历、完善职业画像、优化简历、投递、投递失败和长期没有进展等节点显示一句短文案。文案只认可你实际做过的一步，不评价能力，也不掩盖问题。关闭后页面恢复为纯工具界面。
            </p>
          </div>
          <Switch
            id="encouragement-mode"
            checked={encouragementEnabled}
            onCheckedChange={writeEncouragementMode}
            aria-label="鼓励模式"
          />
        </div>
      </section>
      <section className="rounded-lg border border-line bg-surface p-5 shadow-[0_18px_50px_rgba(49,48,48,0.05)]">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-base font-semibold">{t("localDataTitle")}</h3>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">{t("localDataDescription")}</p>
          </div>
          <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
            <Button
              type="button"
              variant="outline"
              size="lg"
              onClick={() => void handleClearSampleData()}
              disabled={isClearingSampleData || isResettingData}
            >
              {isClearingSampleData ? t("clearingSample") : t("clearSample")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="lg"
              onClick={() => void handleResetData()}
              disabled={isClearingSampleData || isResettingData}
            >
              {isResettingData ? t("resetting") : t("reset")}
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
