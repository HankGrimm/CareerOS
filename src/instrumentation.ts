export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startCampusSyncScheduler } = await import("@/lib/campus-sync/scheduler");
  startCampusSyncScheduler();
}
