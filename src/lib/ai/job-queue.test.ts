import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

let db: PrismaClient;
let queue: typeof import("./job-queue");

const previousUrl = process.env.DATABASE_URL;

beforeAll(async () => {
  const directory = mkdtempSync(join(tmpdir(), "lujie-ai-job-"));
  const file = join(directory, "test.db");
  writeFileSync(file, "");
  process.env.DATABASE_URL = `file:${file.replaceAll("\\", "/")}`;
  const migration = spawnSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: process.env, encoding: "utf8" });
  if (migration.status !== 0) throw new Error(migration.stderr || migration.stdout);
  delete (globalThis as { prisma?: PrismaClient }).prisma;
  vi.resetModules();
  ({ database: db } = await import("@/lib/db"));
  queue = await import("./job-queue");
}, 30_000);

afterAll(async () => {
  await db?.$disconnect();
  delete (globalThis as { prisma?: PrismaClient }).prisma;
  if (previousUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = previousUrl;
});

describe("ai job queue", () => {
  it("stores the prompt encrypted and never in plain text", async () => {
    const { id } = await queue.createAiJob({
      userId: "user-a",
      kind: "resume-analyze",
      payload: { resume: { secret: "张三的手机号 13800000000" } },
    });
    const row = await db.aiJob.findUniqueOrThrow({ where: { id } });
    expect(row.payload).not.toContain("13800000000");
    expect(row.payload.startsWith("v1.")).toBe(true);
  });

  it("runs the job in the owner's context and exposes the result only to them", async () => {
    const { id } = await queue.createAiJob({
      userId: "user-a",
      kind: "resume-analyze",
      payload: { resume: {} },
    });

    let seenUserId: string | null = null;
    queue.startAiJob(id, "user-a", async () => {
      const { getCurrentUserId } = await import("@/lib/auth/current-user");
      seenUserId = await getCurrentUserId();
      return { kind: "resume-analyze", diagnosis: { summary: "ok" } };
    });

    await vi.waitFor(async () => {
      expect((await queue.readAiJob(id, "user-a"))?.status).toBe("SUCCEEDED");
    });

    expect(seenUserId).toBe("user-a");
    const view = await queue.readAiJob(id, "user-a");
    expect(view?.result).toEqual({ kind: "resume-analyze", diagnosis: { summary: "ok" } });
    expect(await queue.readAiJob(id, "user-b")).toBeNull();
  });

  it("records the failure message and clears the prompt when the job throws", async () => {
    const { id } = await queue.createAiJob({
      userId: "user-a",
      kind: "resume-optimize",
      payload: { resume: { secret: "sensitive" } },
    });

    queue.startAiJob(id, "user-a", async () => {
      throw new Error("模型超时");
    });

    await vi.waitFor(async () => {
      expect((await queue.readAiJob(id, "user-a"))?.status).toBe("FAILED");
    });

    const view = await queue.readAiJob(id, "user-a");
    expect(view?.message).toBe("模型超时");
    const row = await db.aiJob.findUniqueOrThrow({ where: { id } });
    expect(row.payload).toBe("");
  });

  it("refuses to run a job twice", async () => {
    const { id } = await queue.createAiJob({
      userId: "user-a",
      kind: "resume-analyze",
      payload: { resume: {} },
    });
    await db.aiJob.update({ where: { id }, data: { status: "RUNNING" } });

    let ran = false;
    queue.startAiJob(id, "user-a", async () => {
      ran = true;
      return { kind: "resume-analyze", diagnosis: {} };
    });
    await new Promise((done) => setTimeout(done, 50));

    expect(ran).toBe(false);
    expect((await queue.readAiJob(id, "user-a"))?.status).toBe("RUNNING");
  });
});
