import { NextResponse } from "next/server";
import { AuthRequiredError } from "@/lib/auth/current-user";
import { requireAdminUser } from "@/lib/auth/admin";
import { readCampusDataset, readCampusSyncStatus, writeCampusSyncStatus } from "@/lib/campus-store";
import { DISABLED_SOURCES, syncCampusCatalog } from "@/lib/campus-sync/run";
import { campusSyncEnabled, campusSyncIntervalMs } from "@/lib/campus-sync/scheduler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

let syncing = false;

export async function GET() {
  try {
    await requireAdminUser();
  } catch (error) {
    const status = error instanceof AuthRequiredError && error.message === "请先登录。" ? 401 : 403;
    return NextResponse.json({ error: error instanceof Error ? error.message : "没有权限。" }, { status });
  }
  const [status, dataset] = await Promise.all([readCampusSyncStatus(), readCampusDataset().catch(() => null)]);
  return NextResponse.json({
    status,
    enabled: campusSyncEnabled(),
    intervalHours: campusSyncIntervalMs() / (60 * 60 * 1000),
    preparedAt: dataset?.preparedAt ?? null,
    total: dataset?.records.length ?? 0,
    sourceName: dataset?.sourceName ?? null,
    skippedSources: DISABLED_SOURCES,
  });
}

export async function POST() {
  try {
    await requireAdminUser();
  } catch (error) {
    const status = error instanceof AuthRequiredError && error.message === "请先登录。" ? 401 : 403;
    return NextResponse.json({ error: error instanceof Error ? error.message : "没有权限。" }, { status });
  }
  if (syncing) {
    return NextResponse.json({ error: "校招库正在同步，请稍后再试。" }, { status: 409 });
  }
  syncing = true;
  await writeCampusSyncStatus({ state: "running", source: "pool", startedAt: new Date().toISOString(), message: "正在同步校招池（土豆 + 附加源）…" });
  try {
    const status = await syncCampusCatalog();
    return NextResponse.json({ status, skippedSources: DISABLED_SOURCES });
  } catch (error) {
    const message = error instanceof Error ? error.message : "校招库同步失败。";
    return NextResponse.json({ error: message }, { status: 503 });
  } finally {
    syncing = false;
  }
}
