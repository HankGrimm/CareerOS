import { copyFile, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CampusDataset } from "./campus";
import { assertCampusDatasetSize, parseCampusDataset } from "./campus-dataset.mjs";

const bundledDir = path.join(process.cwd(), "data", "campus");
const runtimeDir = process.env.CAMPUS_DATA_DIR
  || (process.env.DATABASE_URL?.includes("file:/data/") ? "/data/campus" : bundledDir);
const bundledPath = path.join(bundledDir, "current.json");
const datasetPath = path.join(runtimeDir, "current.json");
const nextPath = path.join(runtimeDir, "current.next.json");
const statusPath = path.join(runtimeDir, "status.json");
let cached: { stamp: string; data: CampusDataset } | undefined;
let seeded: Promise<void> | undefined;

export type CampusSyncSourceReport = {
  id: string;
  name: string;
  ok: boolean;
  count: number;
  message?: string;
};

export type CampusSyncStatus = {
  state: "idle" | "running" | "ok" | "error";
  source?: string;
  startedAt?: string;
  finishedAt?: string;
  sheetRows?: number;
  imported?: number;
  extrasImported?: number;
  extrasFailed?: number;
  total?: number;
  preparedAt?: string;
  message?: string;
  sources?: CampusSyncSourceReport[];
};

export function campusDatasetPath() {
  return datasetPath;
}

async function seedRuntimeDataset() {
  if (datasetPath === bundledPath) return;
  try {
    await stat(datasetPath);
    return;
  } catch {
    await mkdir(runtimeDir, { recursive: true });
    await copyFile(bundledPath, datasetPath);
  }
}

function ensureSeeded() {
  seeded ??= seedRuntimeDataset().catch(() => {
    seeded = undefined;
  });
  return seeded;
}

export async function readCampusDataset() {
  await ensureSeeded();
  try {
    const info = await stat(datasetPath);
    assertCampusDatasetSize(info.size);
    const stamp = `${info.mtimeMs}:${info.size}`;
    if (cached?.stamp === stamp) return cached.data;
    const data = parseCampusDataset(await readFile(datasetPath, "utf8"));
    cached = { stamp, data };
    return data;
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      cached = undefined;
      return null;
    }
    throw error;
  }
}

export async function writeCampusDataset(dataset: CampusDataset) {
  const payload = `${JSON.stringify(dataset)}\n`;
  assertCampusDatasetSize(Buffer.byteLength(payload));
  await mkdir(runtimeDir, { recursive: true });
  await writeFile(nextPath, payload, "utf8");
  await rename(nextPath, datasetPath);
  cached = undefined;
  await readCampusDataset();
}

export async function readCampusSyncStatus(): Promise<CampusSyncStatus> {
  try {
    const parsed = JSON.parse(await readFile(statusPath, "utf8")) as CampusSyncStatus;
    return parsed && typeof parsed === "object" ? parsed : { state: "idle" };
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return { state: "idle" };
    }
    return { state: "idle", message: "同步状态读取失败。" };
  }
}

export async function writeCampusSyncStatus(status: CampusSyncStatus) {
  await mkdir(runtimeDir, { recursive: true });
  await writeFile(statusPath, `${JSON.stringify(status, null, 2)}\n`, "utf8");
}
