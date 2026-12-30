"use client";

import type { ReactNode } from "react";
import { Loader2, X } from "lucide-react";
import { useTranslations } from "next-intl";

import type { NavKey } from "@/lib/navigation";
import { buildDashboardSummary } from "@/lib/dashboard";
import { cn } from "@/lib/utils";
import type { ApplicationView, JobView } from "@/components/app/types";
import type { AiReviewSummary, AiTaskState } from "@/stores/ai-task-store";

export type HeaderMenuKey = "notifications" | "profile";

export function HeaderIconButton({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "relative grid h-8 w-8 place-items-center rounded-lg transition hover:bg-surface-low",
        active && "bg-surface-low shadow-[inset_0_0_0_1px_var(--border)]",
      )}
      aria-label={label}
      title={label}
    >
      {children}
    </button>
  );
}

export function HeaderMenuPanel({
  menu,
  reminders,
  dashboard,
  resumeVersionCount,
  provider,
  aiTask,
  reviews,
  onOpenReview,
  onNavigate,
  onClose,
}: {
  menu: HeaderMenuKey;
  reminders: Array<{ application: ApplicationView; job?: JobView; dueDate: string | null }>;
  dashboard: ReturnType<typeof buildDashboardSummary>;
  resumeVersionCount: number;
  provider: string;
  aiTask: AiTaskState | null;
  reviews: AiReviewSummary[];
  onOpenReview: () => void;
  onNavigate: (key: NavKey) => void;
  onClose: () => void;
}) {
  const t = useTranslations("app.menu");
  const aiRunning = aiTask && (aiTask.status === "PENDING" || aiTask.status === "RUNNING");

  return (
    <section className="absolute right-0 top-11 z-50 w-80 rounded-xl border border-line bg-surface p-4 text-left text-sm text-foreground shadow-[0_18px_60px_rgba(49,48,48,0.14)]">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-serif text-lg font-semibold">
          {t(menu)}
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="grid h-7 w-7 place-items-center rounded-md text-muted-foreground hover:bg-surface-low hover:text-foreground"
          aria-label={t("close")}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {menu === "notifications" && (
        <div className="space-y-3">
          {aiTask ? (
            <div className="rounded-lg border border-line bg-surface-low p-3">
              <p className="flex items-center gap-2 font-medium">
                {aiRunning ? <Loader2 className="h-4 w-4 animate-spin text-primary" /> : null}
                {aiRunning ? t("aiRunning") : aiTask.status === "SUCCEEDED" ? t("aiDone") : t("aiFailed")}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">{aiTask.error || aiTask.message}</p>
              {aiTask.status === "SUCCEEDED" ? (
                <button
                  type="button"
                  onClick={onOpenReview}
                  className="mt-2 w-full rounded-lg bg-primary px-3 py-2 text-sm font-medium text-white"
                >
                  {t("aiViewReview")}
                </button>
              ) : null}
            </div>
          ) : null}

          {reminders.length > 0 ? (
            reminders.map(({ application, job, dueDate }) => (
              <div key={application.id} className="rounded-lg bg-surface-low p-3">
                <p className="font-medium">{job?.company ?? t("unknownCompany")} · {job?.title ?? t("unknownTitle")}</p>
                <p className="mt-1 text-xs text-muted-foreground">{t("followUpDate", { date: dueDate ?? "" })}</p>
              </div>
            ))
          ) : (
            <p className="rounded-lg bg-surface-low p-3 text-muted-foreground">{t("noReminders")}</p>
          )}

          {reviews.length ? (
            <div className="space-y-1">
              <p className="text-xs font-medium text-muted-foreground">{t("aiReviewHistory")}</p>
              {reviews.slice(0, 3).map((review) => (
                <button
                  key={review.id}
                  type="button"
                  onClick={onOpenReview}
                  className="w-full rounded-lg bg-surface-low p-2 text-left text-xs transition hover:bg-primary-soft/40"
                >
                  <span className="block text-muted-foreground">
                    {new Date(review.createdAt).toLocaleString()} · {t("aiReviewIssues", { count: review.issueCount })}
                  </span>
                  <span className="line-clamp-1">{review.summary || t("aiReviewNoSummary")}</span>
                </button>
              ))}
            </div>
          ) : null}

          <button
            type="button"
            onClick={() => onNavigate("pipeline")}
            className="w-full rounded-lg bg-primary px-3 py-2 text-sm font-medium text-white"
          >
            {t("openPipeline")}
          </button>
        </div>
      )}

      {menu === "profile" && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg bg-surface-low p-3">
              <p className="text-xs text-muted-foreground">{t("followUpsDue")}</p>
              <p className="mt-1 text-lg font-semibold">{dashboard.metrics.followUpsDue}</p>
            </div>
            <div className="rounded-lg bg-surface-low p-3">
              <p className="text-xs text-muted-foreground">{t("resumeVersions")}</p>
              <p className="mt-1 text-lg font-semibold">{resumeVersionCount}</p>
            </div>
          </div>
          <div className="rounded-lg bg-surface-low p-3 text-xs leading-5 text-muted-foreground">
            <p>{t("mode")}</p>
            <p>{t("provider", { provider })}</p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate("dashboard")}
            className="w-full rounded-lg bg-primary px-3 py-2 text-sm font-medium text-white"
          >
            {t("backDashboard")}
          </button>
        </div>
      )}
    </section>
  );
}
