"use client";

import { create } from "zustand";

export type AiTaskKind = "resume-analyze" | "resume-optimize";

export type AiTaskState = {
  id: string;
  kind: AiTaskKind;
  status: "PENDING" | "RUNNING" | "SUCCEEDED" | "FAILED";
  message: string;
  error: string;
};

export type AiReviewSummary = {
  id: string;
  kind: string;
  issueCount: number;
  summary: string;
  createdAt: string;
};

const ACTIVE_JOB_KEY = "careeros:ai-active-job";

interface AiTaskStore {
  /** Lives above the dialog so closing the dialog never cancels the task. */
  task: AiTaskState | null;
  reviews: AiReviewSummary[];
  /** Set when a review finishes while the user is not looking at it. */
  unreadReviewId: string | null;
  /** Bumped by the topbar so the resume workspace reopens the review dialog. */
  openReviewRequest: number;
  setTask: (task: AiTaskState | null) => void;
  patchTask: (patch: Partial<AiTaskState>) => void;
  setReviews: (reviews: AiReviewSummary[]) => void;
  setUnreadReviewId: (id: string | null) => void;
  requestOpenReview: () => void;
}

export const useAiTaskStore = create<AiTaskStore>((set) => ({
  task: null,
  reviews: [],
  unreadReviewId: null,
  openReviewRequest: 0,
  setTask: (task) => set({ task }),
  patchTask: (patch) =>
    set((state) => (state.task ? { task: { ...state.task, ...patch } } : state)),
  setReviews: (reviews) => set({ reviews }),
  setUnreadReviewId: (unreadReviewId) => set({ unreadReviewId }),
  requestOpenReview: () => set((state) => ({ openReviewRequest: state.openReviewRequest + 1 })),
}));

export function rememberActiveJob(id: string) {
  try {
    window.localStorage.setItem(ACTIVE_JOB_KEY, id);
  } catch {
    // Storage unavailable; the task still runs, it just cannot be re-attached after a refresh.
  }
}

export function forgetActiveJob() {
  try {
    window.localStorage.removeItem(ACTIVE_JOB_KEY);
  } catch {
    // Ignore.
  }
}

export function readActiveJobId(): string | null {
  try {
    return window.localStorage.getItem(ACTIVE_JOB_KEY);
  } catch {
    return null;
  }
}
