import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { parseCampusDataset } from "../src/lib/campus-dataset.mjs";
import { mergeRecords, parseBoard, parseCampusList, sources } from "../src/lib/campus-sources.mjs";
import { syncCampus } from "../src/lib/campus-sync.mjs";

const listing = {
  公司名称: "示例公司", 招聘岗位: "AI 开发", 更新时间: "2026/12/26", 截止时间: "2027/1/6",
  招聘对象: ["2027届"], 批次: ["实习"], 工作地点: ["广州", "深圳"],
  官方公告: "https://example.org/detail/1", 投递方式: "https://example.org/apply",
};
const board = {
  id: 7, title: "Software Engineer (Intern)", location: { name: "Hong Kong; Shanghai" },
  absolute_url: "https://example.org/job/7", updated_at: "2026-12-25T19:00:00Z",
};
const baseline = {
  schemaVersion: 1, sourceName: "test", preparedAt: "2026-12-20",
  records: [{ ...parseCampusList([{ ...listing, 公司名称: "本地", 更新时间: "2026/12/19" }])[0], id: "existing" }],
};

async function setup(t) {
  const directory = await mkdtemp(path.join(tmpdir(), "campus-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const base = path.join(directory, "bundled.json");
  await writeFile(base, JSON.stringify(baseline));
  return { directory, base };
}

test("clean public rows, preserve dates and stable IDs, reject unsafe links and placeholders", () => {
  const records = parseCampusList([{}, listing, { ...listing, 更新时间: "2026.12.23" },
    { ...listing, 公司名称: "乙", 招聘岗位: "实习生", 截止时间: "2027/2/30", 投递方式: "javascript:bad" },
    { ...listing, 投递方式: "投递", 官方公告: "data:text/plain,test" }]);
  assert.equal(records.length, 2);
  assert.equal(records[0].updatedAt, "2026-12-26");
  assert.equal(records[0].deadlineDate, "2027-01-06");
  assert.equal(records[1].applyUrl, null);
  assert.equal(records[1].deadlineDate, null);
  assert.equal(parseCampusList([{ ...listing, 截止时间: "招满为止" }])[0].id, records[0].id);
  assert.throws(() => parseCampusList([{}]));
});

test("newer duplicate updates original ID, unrelated jobs sharing a site are separate", () => {
  const [old] = baseline.records;
  const [newer] = parseCampusList([{ ...listing, 公司名称: "本地" }]);
  const result = mergeRecords([[newer, { ...newer, positions: "产品经理", id: "p" }]], [old]);
  assert.equal(result.length, 2);
  assert.equal(result[0].id, "existing");
  assert.equal(result[0].updatedAt, "2026-12-26");
});

test("only explicit early jobs in target locations, with no inferred cohort", () => {
  const jobs = parseBoard({ jobs: [board, { ...board, title: "Campus Recruiter" },
    { ...board, location: { name: "Berlin" } }] }, "demo", "Demo");
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].updatedAt, "2026-12-26");
  assert.equal(jobs[0].location, "香港; 上海");
  assert.deepEqual(jobs[0].targets, []);
  assert.throws(() => parseBoard({ jobs: [] }, "demo", "Demo"));
});

test("HTTP validators, failure recovery, scheduled deduplication and untouched bundled file", async (t) => {
  const paths = await setup(t);
  const feeds = [sources[1]];
  const run = (request) => syncCampus({ paths, feeds, request });
  const first = await run(async () => Response.json([listing], { headers: { ETag: '"v1"' } }));
  assert.equal(first.records.length, 2);
  let validator, encoding;
  const second = await run(async (_, { headers }) => {
    validator = headers["If-None-Match"];
    encoding = headers["Accept-Encoding"];
    return new Response(null, { status: 304 });
  });
  assert.equal(validator, '"v1"');
  assert.equal(encoding, "gzip");
  assert.equal(second.sync.sources[0].ok, true);
  assert.deepEqual(second.records, first.records);
  for (const bad of [() => Response.json([]), () => new Response("<html>"), () => Response.json([{ ...listing, 更新时间: "2025/1/2" }]),
    () => new Response("{}", { headers: { "Content-Length": "60000000" } }), () => new Response(null, { status: 403 })]) {
    const next = await run(bad);
    assert.equal(next.sync.sources[0].ok, false);
    assert.equal(next.sync.sources[0].lastSuccessAt, second.sync.sources[0].lastSuccessAt);
    assert.deepEqual(next.records, first.records);
  }
  const updated = await run(() => Response.json([{ ...listing, 截止时间: "2027-01-31" }]));
  assert.equal(updated.records[1].deadlineDate, "2027-01-31");
  assert.equal(updated.records[1].id, first.records[1].id);
  assert.equal(await syncCampus({ paths, feeds, scheduled: true, request: () => assert.fail() }), null);
  assert.deepEqual(JSON.parse(await readFile(paths.base, "utf8")), baseline);
  assert.deepEqual(parseCampusDataset(await readFile(path.join(paths.directory, "current.json"), "utf8")), updated);
});

test("a failed feed cannot erase another, withdrawn employer roles disappear after a valid refresh", async (t) => {
  const paths = await setup(t);
  const feeds = [sources[1], sources[2]];
  let count = 0;
  const first = await syncCampus({ paths, feeds, request: (url) => {
    if (url.includes("greenhouse.io")) return Response.json({ jobs: [board] });
    if (count++ === 0) return new Response(null, { status: 502 });
    return Response.json([listing]);
  } });
  assert.equal(count, 2);
  assert.equal(first.records.length, 3);
  const second = await syncCampus({ paths, feeds, request: (url) => url.includes("greenhouse.io")
    ? Response.json({ jobs: [{ ...board, title: "Senior Developer" }] })
    : new Response(null, { status: 403 }) });
  assert.equal(second.records.length, 2);
  assert.equal(second.records[1].company, listing.公司名称);
  assert.deepEqual(second.sync.sources.map((f) => f.ok), [false, true]);
});

test("first-run failure preserves local records and concurrent writers skip", async (t) => {
  const paths = await setup(t);
  const feeds = [sources[0]];
  const result = await syncCampus({ paths, feeds, request: () => new Response(null, { status: 403 }) });
  assert.deepEqual(result.records, baseline.records);
  assert.equal(result.sync.sources[0].lastSuccessAt, null);
  await writeFile(path.join(paths.directory, "sync.lock"), "busy");
  assert.equal(await syncCampus({ paths, feeds, request: () => assert.fail() }), null);
});

test("refuse a live directory that would overwrite the original", async (t) => {
  const paths = await setup(t);
  const base = path.join(paths.directory, "current.json");
  await writeFile(base, JSON.stringify(baseline));
  await assert.rejects(syncCampus({ paths: { ...paths, base }, feeds: [] }), /separate/);
  assert.deepEqual(JSON.parse(await readFile(base, "utf8")), baseline);
});
