import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { assertCampusDatasetSize, campusDatasetSchema, parseCampusDataset } from "./campus-dataset.mjs";
import { campusPaths } from "./campus-paths.mjs";
import { sources, mergeRecords } from "./campus-sources.mjs";

export function intervalMinutes() {
  const n = Number(process.env.CAMPUS_SYNC_MINUTES);
  return Number.isInteger(n) && n >= 5 && n <= 1440 ? n : 10;
}

async function writeJson(file, data) {
  const json = JSON.stringify(data);
  assertCampusDatasetSize(Buffer.byteLength(json));
  const tmp = file + "." + randomUUID() + ".tmp";
  try {
    await writeFile(tmp, json, { flag: "wx" });
    await rename(tmp, file);
  } finally {
    await rm(tmp, { force: true });
  }
}

async function readJson(file) {
  assertCampusDatasetSize((await stat(file)).size);
  return readFile(file, "utf8");
}

async function decode(response) {
  if (response.status !== 200 || !response.body) throw new Error("HTTP " + response.status);
  assertCampusDatasetSize(Number(response.headers.get("content-length")));
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    assertCampusDatasetSize(bytes);
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

const newest = (items) => items.reduce((date, row) => row.updatedAt && row.updatedAt > date ? row.updatedAt : date, "");

async function download(source, previous, request) {
  // GitHub serves the same public file from the Contents API and raw host. Validators differ.
  const api = source.url.startsWith("https://raw.githubusercontent.com/")
    ? source.url.replace("raw.githubusercontent.com/", "api.github.com/repos/").replace("/main/", "/contents/")
    : undefined;
  const preferred = previous?.endpoint ?? (source.type === "snapshot" ? "api" : "raw");
  const signal = AbortSignal.timeout(540000);
  for (let attempt = 0; ; attempt++) {
    try {
      const useApi = api && (attempt === 1 ? preferred !== "api" : preferred === "api");
      const endpoint = useApi ? "api" : "raw";
      const headers = { "Accept-Encoding": "gzip", Accept: useApi ? "application/vnd.github.raw+json" : "application/json" };
      if (previous?.etag && previous.endpoint === endpoint) headers["If-None-Match"] = previous.etag;
      const response = await request(useApi ? api : source.url, { cache: "no-store", redirect: "error", signal, headers });
      if (response.status === 304 && headers["If-None-Match"]) return { unchanged: true, endpoint };
      if (api && !attempt && response.status >= 500) {
        await response.body?.cancel();
        continue;
      }
      return { json: await decode(response), etag: response.headers.get("etag"), endpoint };
    } catch (error) {
      // fetch rejects connection and mid-stream errors with TypeError. Do not retry invalid feeds or HTTP refusals.
      if (attempt >= 2 || !(error instanceof TypeError) || signal.aborted) throw error;
      await delay(2000 * (attempt + 1), undefined, { signal });
    }
  }
}

async function refresh(source, directory, request) {
  const file = path.join(directory, source.id + ".json");
  let previous;
  try {
    const cached = JSON.parse(await readJson(file));
    if (typeof cached.lastSuccessAt !== "string" || !Number.isFinite(Date.parse(cached.lastSuccessAt))) throw new Error("Bad time");
    previous = { ...cached, dataset: campusDatasetSchema.parse(cached.dataset) };
  } catch (error) {
    if (error.code !== "ENOENT") console.warn("[campus] Invalid cache for " + source.id);
  }
  try {
    const response = await download(source, previous, request);
    let dataset;
    const unchanged = response.unchanged && previous?.etag;
    if (unchanged) {
      dataset = previous.dataset;
    } else {
      const parsed = source.parse(response.json);
      const records = parsed.records;
      const preparedAt = parsed.preparedAt || newest(records) || "1970-01-01";
      dataset = campusDatasetSchema.parse({ schemaVersion: 1, sourceName: source.name, preparedAt, records });
      if (source.type !== "employer" && (!records.length || (previous &&
        (records.length < previous.dataset.records.length * 0.6 || preparedAt < previous.dataset.preparedAt)))) {
        throw new Error("Empty, truncated or older catalog");
      }
    }
    const lastSuccessAt = new Date().toISOString();
    const etag = unchanged ? previous.etag : response.etag;
    await writeJson(file, { dataset, etag, lastSuccessAt, endpoint: response.endpoint });
    return { source, dataset, ok: true, lastSuccessAt };
  } catch (error) {
    console.warn("[campus] " + source.id + " unavailable: " + error.name + (error.cause?.code ? " " + error.cause.code : ""));
    return { source, dataset: previous?.dataset, ok: false, lastSuccessAt: previous?.lastSuccessAt ?? null };
  }
}

// Multiple Next workers, local CLI runs and restarts share one short-lived exclusive lock.
async function acquire(directory) {
  const file = path.join(directory, "sync.lock");
  try {
    if (Date.now() - (await stat(file)).mtimeMs > 12 * 60000) await rm(file, { force: true });
    else return null;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  try {
    const handle = await open(file, "wx");
    await handle.close();
    return () => rm(file, { force: true });
  } catch (error) {
    if (error.code === "EEXIST") return null;
    throw error;
  }
}

export async function syncCampus({ paths = campusPaths(), feeds = sources, request = fetch, scheduled = false } = {}) {
  const { base, directory } = paths;
  if (path.relative(path.resolve(directory, "current.json"), path.resolve(base)) === "") throw new Error("Keep the live directory separate from the bundled file");
  await mkdir(directory, { recursive: true });
  const release = await acquire(directory);
  if (!release) return null;
  try {
    const file = path.join(directory, "current.json");
    if (scheduled) {
      const updated = await stat(file).catch(() => null);
      if (updated && Date.now() - updated.mtimeMs < intervalMinutes() * 60000 - 1000) return null;
    }
    const bundled = parseCampusDataset(await readJson(base));
    const refreshed = await Promise.all(feeds.map((feed) => refresh(feed, directory, request)));
    const snapshot = refreshed.find((f) => f.source.type === "snapshot");
    const baseline = snapshot?.dataset && snapshot.dataset.preparedAt >= bundled.preparedAt &&
      snapshot.dataset.records.length >= bundled.records.length * 0.6 ? snapshot.dataset : bundled;
    const groups = refreshed.filter((f) => f.source.type !== "snapshot" && f.dataset)
      .map((f) => f.dataset.records.map((r) => ({ ...r, sourceLabel: f.source.name })));
    const records = mergeRecords(groups, baseline.records);
    const latest = newest(records);
    const sync = {
      checkedAt: new Date().toISOString(), intervalMinutes: intervalMinutes(),
      sources: refreshed.map(({ source, ok, dataset, lastSuccessAt }) => ({
        name: source.name, ok, lastSuccessAt, count: dataset?.records.length ?? 0,
      })),
    };
    const result = campusDatasetSchema.parse({
      schemaVersion: 1, sourceName: baseline.sourceName, records, sync,
      preparedAt: latest > baseline.preparedAt ? latest : baseline.preparedAt,
    });
    await writeJson(file, result);
    return result;
  } finally {
    await release();
  }
}

export function scheduleCampusSync() {
  const tick = async () => {
    try {
      const result = await syncCampus({ scheduled: true });
      if (result) console.info("[campus] " + result.records.length + " records, " +
        result.sync.sources.filter((s) => s.ok).length + "/" + result.sync.sources.length + " sources checked");
    } catch (error) {
      console.error("[campus] Sync failed, keeping previous snapshot.", error.code ?? error.name);
    } finally {
      // Only check the local timestamp on this timer. Network I/O follows the configured interval.
      setTimeout(tick, 60_000).unref();
    }
  };
  void tick();
}
