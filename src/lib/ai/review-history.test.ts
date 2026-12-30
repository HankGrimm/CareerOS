import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

let db: PrismaClient;
let history: typeof import("./review-history");

const previousUrl = process.env.DATABASE_URL;

beforeAll(async () => {
  const directory = mkdtempSync(join(tmpdir(), "lujie-ai-review-"));
  const file = join(directory, "test.db");
  writeFileSync(file, "");
  process.env.DATABASE_URL = `file:${file.replaceAll("\\", "/")}`;
  const migration = spawnSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: process.env, encoding: "utf8" });
  if (migration.status !== 0) throw new Error(migration.stderr || migration.stdout);
  delete (globalThis as { prisma?: PrismaClient }).prisma;
  vi.resetModules();
  ({ database: db } = await import("@/lib/db"));
  history = await import("./review-history");
}, 30_000);

afterAll(async () => {
  await db?.$disconnect();
  delete (globalThis as { prisma?: PrismaClient }).prisma;
  if (previousUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = previousUrl;
});

describe("ai review history", () => {
  it("stores the diagnosis encrypted and never in plain text", async () => {
    const { id } = await history.saveAiReview({
      userId: "user-a",
      kind: "resume-analyze",
      diagnosis: { summary: "张三的手机号 13800000000", issues: [{ id: "issue-1" }] },
    });
    const row = await db.aiReview.findUniqueOrThrow({ where: { id } });
    expect(row.result).not.toContain("13800000000");
    expect(row.result.startsWith("v1.")).toBe(true);
    expect(row.issueCount).toBe(1);
  });

  it("keeps reviews per user and returns them newest first", async () => {
    await history.saveAiReview({ userId: "user-b", kind: "resume-analyze", diagnosis: { summary: "first", issues: [] } });
    await history.saveAiReview({ userId: "user-b", kind: "resume-analyze", diagnosis: { summary: "second", issues: [] } });
    await history.saveAiReview({ userId: "user-c", kind: "resume-analyze", diagnosis: { summary: "other", issues: [] } });

    const list = await history.listAiReviews("user-b");
    expect(list.map((item) => item.summary)).toEqual(["second", "first"]);
    expect(await history.listAiReviews("user-c")).toHaveLength(1);
  });

  it("never exposes another user's review detail", async () => {
    const { id } = await history.saveAiReview({
      userId: "user-a",
      kind: "resume-analyze",
      diagnosis: { summary: "private", issues: [] },
    });
    expect((await history.readAiReview(id, "user-a"))?.diagnosis).toEqual({ summary: "private", issues: [] });
    expect(await history.readAiReview(id, "user-b")).toBeNull();
  });

  it("trims history to the most recent reviews", async () => {
    for (let index = 0; index < 32; index += 1) {
      await history.saveAiReview({
        userId: "user-trim",
        kind: "resume-analyze",
        diagnosis: { summary: `review-${index}`, issues: [] },
      });
    }
    const list = await history.listAiReviews("user-trim");
    expect(list).toHaveLength(30);
    expect(list[0]?.summary).toBe("review-31");
  });
});
