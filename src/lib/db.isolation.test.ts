import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import type { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Regression test for the per-user scoping extension in src/lib/db.ts.
 * Scoping must not depend on the caller having written a `where` clause: a bare
 * findMany / count / updateMany previously reached every user's rows.
 */
describe("per-user scoping without an explicit where", () => {
  let database: PrismaClient;
  let prisma: PrismaClient;
  let directory: string;
  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), "lujie-isolation-"));
    const databasePath = join(directory, "test.db");
    writeFileSync(databasePath, "");
    process.env.DATABASE_URL = `file:${databasePath.replaceAll("\\", "/")}`;
    const migration = spawnSync(
      process.execPath,
      [resolve("node_modules/prisma/build/index.js"), "migrate", "deploy"],
      { cwd: process.cwd(), env: process.env, encoding: "utf8" },
    );
    if (migration.status !== 0) throw new Error(migration.stderr || migration.stdout);

    delete (globalThis as { prisma?: PrismaClient }).prisma;
    vi.resetModules();
    ({ database, prisma } = await import("./db"));
  }, 30_000);

  afterAll(async () => {
    await database?.$disconnect();
    delete (globalThis as { prisma?: PrismaClient }).prisma;
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    rmSync(directory, { recursive: true, force: true });
  });

  it("hides other users' drafts and facts from bare list, count and bulk update calls", async () => {
    // vitest runs with NODE_ENV=test, so getCurrentUserId() resolves to "test-user".
    const mine = await database.careerProfile.create({ data: { id: "profile-mine", userId: "test-user" } });
    const theirs = await database.careerProfile.create({ data: { id: "profile-theirs", userId: "other-user" } });

    await database.careerStoryDraft.create({
      data: {
        id: "draft-mine", userId: "test-user", profileId: mine.id, status: "AWAITING_CONFIRM",
        sourceText: "我的经历", sourceType: "USER_NARRATION",
        items: [], missingFields: [], conflicts: [], questions: [], committedFactIds: [],
      },
    });
    await database.careerStoryDraft.create({
      data: {
        id: "draft-theirs", userId: "other-user", profileId: theirs.id, status: "AWAITING_CONFIRM",
        sourceText: "别人的经历", sourceType: "USER_NARRATION",
        items: [], missingFields: [], conflicts: [], questions: [], committedFactIds: [],
      },
    });

    const listed = await prisma.careerStoryDraft.findMany({ orderBy: { id: "asc" } });
    expect(listed.map((draft) => draft.id)).toEqual(["draft-mine"]);
    expect(await prisma.careerStoryDraft.count()).toBe(1);
    expect(await prisma.careerStoryDraft.findFirst()).toMatchObject({ id: "draft-mine" });

    // A bare updateMany must not touch another user's rows either.
    const updated = await prisma.careerStoryDraft.updateMany({ data: { status: "ABANDONED" } });
    expect(updated.count).toBe(1);
    expect(await database.careerStoryDraft.findUniqueOrThrow({ where: { id: "draft-theirs" } })).toMatchObject({
      status: "AWAITING_CONFIRM",
    });

    // Passing an explicit userId still wins, so system code can address any owner deliberately.
    expect(await prisma.careerStoryDraft.count({ where: { userId: "other-user" } })).toBe(1);
  });
});
