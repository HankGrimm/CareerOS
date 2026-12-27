import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { CampusDataset } from "@/lib/campus";
import { assertCampusDatasetSize, parseCampusDataset } from "./campus-dataset.mjs";
import { campusPaths } from "./campus-paths.mjs";

let cached: { stamp: string; data: CampusDataset } | undefined;

async function readSnapshot(file: string) {
  const info = await stat(file);
  assertCampusDatasetSize(info.size);
  const stamp = [file, info.ino, info.mtimeMs, info.size].join(":");
  if (cached?.stamp === stamp) return cached.data;
  const data = parseCampusDataset(await readFile(file, "utf8"));
  cached = { stamp, data };
  return data;
}

export async function readCampusDataset() {
  const { base, directory } = campusPaths();
  if (process.env.CAMPUS_AUTO_SYNC === "1") {
    try {
      return await readSnapshot(path.join(directory, "current.json"));
    } catch (error) {
      // Initial synchronization or an unreadable cache must not block local search.
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn("[campus] Using bundled snapshot");
    }
  }
  try {
    return await readSnapshot(base);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      cached = undefined;
      return null;
    }
    throw error;
  }
}
