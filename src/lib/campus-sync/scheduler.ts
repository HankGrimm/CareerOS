import { writeCampusSyncStatus } from "../campus-store";
import { syncCampusCatalog } from "./run";

const DEFAULT_INTERVAL_MS = 6 * 60 * 60 * 1000;
let timer: ReturnType<typeof setInterval> | undefined;
let running = false;

export function campusSyncIntervalMs() {
  const hours = Number(process.env.CAMPUS_SYNC_INTERVAL_HOURS ?? "6");
  if (!Number.isFinite(hours) || hours <= 0) return 0;
  return Math.max(1, hours) * 60 * 60 * 1000;
}

export function campusSyncEnabled() {
  return Boolean(process.env.TENCENT_DOCS_ACCESS_TOKEN || process.env.TDOC_OAUTH_ACCESS_TOKEN)
    && process.env.CAMPUS_SYNC_DISABLED !== "1"
    && campusSyncIntervalMs() > 0;
}

export async function runScheduledCampusSync() {
  if (running || !campusSyncEnabled()) return;
  running = true;
  await writeCampusSyncStatus({ state: "running", source: "pool", startedAt: new Date().toISOString(), message: "正在同步校招池（土豆 + 附加源）…" });
  try {
    await syncCampusCatalog();
  } catch (error) {
    console.error("[CareerOS] campus sync failed", error instanceof Error ? error.message : error);
  } finally {
    running = false;
  }
}

export function startCampusSyncScheduler() {
  if (timer || !campusSyncEnabled()) return;
  const interval = campusSyncIntervalMs() || DEFAULT_INTERVAL_MS;
  const delay = Number(process.env.CAMPUS_SYNC_INITIAL_DELAY_MS ?? "15000");
  setTimeout(() => {
    void runScheduledCampusSync();
  }, Number.isFinite(delay) ? Math.max(0, delay) : 15000);
  timer = setInterval(() => {
    void runScheduledCampusSync();
  }, interval);
  timer.unref?.();
}
