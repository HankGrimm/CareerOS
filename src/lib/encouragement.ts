import type { ApplicationStatus } from "@/lib/types";

/**
 * Encouragement mode (鼓励模式).
 *
 * Rules from the design discussion:
 * - Short, action-oriented, tied to real progress. No cheap pep talks.
 * - Never cover up difficulty. Problems are still stated plainly.
 * - Never praise ability. Acknowledge the step the user actually took.
 * - Off by default: the toggle lives in settings.
 */

export const ENCOURAGEMENT_SCENES = [
  "hero",
  "createResume",
  "profileComplete",
  "resumeOptimized",
  "applicationStarted",
  "applicationSubmitted",
  "applicationRejected",
  "stalled",
] as const;

export type EncouragementScene = (typeof ENCOURAGEMENT_SCENES)[number];

export type EncouragementContext = {
  /** Days since the newest activity in the pipeline. */
  daysSinceActivity?: number;
  /** Offer count, used only to pick a factual line, never to rank the user. */
  offers?: number;
};

const HERO_LINES = [
  "你的下一份工作，不应该由过去定义。",
  "不必成为别人，只需要成为更好的自己。",
  "每一份经历都值得记录，每一次尝试都值得认真对待。",
];

const CREATE_RESUME_LINES = [
  "每一段经历，都值得被看见。",
  "先写下第一段，剩下的会慢慢清楚。",
];

const PROFILE_COMPLETE_LINES = [
  "你比简历上的几行字更有价值。",
  "这些事实只有你有，别人拿不走。",
];

const RESUME_OPTIMIZED_LINES = [
  "不只是修改简历，而是重新发现你的优势。",
  "你原本就有的东西，现在被看见了。",
];

const APPLICATION_STARTED_LINES = [
  "机会不会自己出现，但你可以主动靠近。",
  "把想去的岗位记下来，先让这件事有个位置。",
];

const APPLICATION_SUBMITTED_LINES = [
  "又向下一站迈进了一步。",
  "这一次是你主动递出去的。",
];

const APPLICATION_REJECTED_LINES = [
  "一次未被选择，不代表你不值得被选择。",
  "这次不合适，只说明这次不合适。",
];

const STALLED_LINES = [
  "慢一点没关系，别停下认识自己的脚步。",
  "没推进的日子，也是在攒下一步。",
];

const SCENE_LINES: Record<EncouragementScene, string[]> = {
  hero: HERO_LINES,
  createResume: CREATE_RESUME_LINES,
  profileComplete: PROFILE_COMPLETE_LINES,
  resumeOptimized: RESUME_OPTIMIZED_LINES,
  applicationStarted: APPLICATION_STARTED_LINES,
  applicationSubmitted: APPLICATION_SUBMITTED_LINES,
  applicationRejected: APPLICATION_REJECTED_LINES,
  stalled: STALLED_LINES,
};

/** Stable pick: the same scene shows the same line until the scene changes. */
function pickLine(scene: EncouragementScene, seed: number) {
  const lines = SCENE_LINES[scene];
  const index = Math.abs(Math.trunc(seed)) % lines.length;
  return lines[index] ?? lines[0];
}

export function encouragementLine(scene: EncouragementScene, seed = 0): string {
  return pickLine(scene, seed);
}

export function encouragementForStatus(status: ApplicationStatus, seed = 0): string | null {
  if (status === "REJECTED") return encouragementLine("applicationRejected", seed);
  if (status === "APPLIED" || status === "ASSESSMENT" || status === "INTERVIEW") {
    return encouragementLine("applicationSubmitted", seed);
  }
  return null;
}

/** Stalled: no active application moved in a while. Thresholds stay conservative. */
export function isStalled(daysSinceActivity: number | undefined): boolean {
  return typeof daysSinceActivity === "number" && daysSinceActivity >= 14;
}

export function stalledLine(daysSinceActivity: number | undefined, seed = 0): string | null {
  return isStalled(daysSinceActivity) ? encouragementLine("stalled", seed) : null;
}

export const BRAND_TAGLINE = "你的故事，由你书写。";
export const BRAND_SUBTITLE = "CareerOS — 不只是找到下一份工作，而是找到自己想成为的人。";
