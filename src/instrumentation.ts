export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.CAMPUS_AUTO_SYNC === "1" &&
      !process.env.VERCEL && process.env.NEXT_PHASE !== "phase-production-build") {
    const runtime = globalThis as typeof globalThis & { campusSyncStarted?: boolean };
    if (runtime.campusSyncStarted) return;
    const { scheduleCampusSync } = await import("./lib/campus-sync.mjs");
    runtime.campusSyncStarted = true;
    scheduleCampusSync();
  }
}
