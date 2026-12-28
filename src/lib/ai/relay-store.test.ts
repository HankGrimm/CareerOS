import { afterEach, describe, expect, it } from "vitest";

import {
  claimRelayTask,
  clearRelayTasksForTests,
  completeRelayTask,
  createRelayTask,
} from "./relay-store";

const baseTask = {
  providerId: "custom",
  model: "intranet-model",
  baseUrl: "https://oneapi-comate.baidu-int.com/v1",
  system: "system",
  prompt: "prompt",
  extraBody: {},
};

describe("relay store", () => {
  afterEach(() => clearRelayTasksForTests());

  it("delivers a task only to the owning user and resolves with the reported text", async () => {
    const { taskId, promise } = await createRelayTask(baseTask);
    expect(await claimRelayTask("other-user")).toBeNull();
    const claimed = await claimRelayTask("test-user");
    expect(claimed?.taskId).toBe(taskId);
    expect(claimed).not.toHaveProperty("apiKey");
    expect(completeRelayTask(taskId, "other-user", { ok: true, text: "{}" })).toBe(false);
    expect(completeRelayTask(taskId, "test-user", { ok: true, text: '{"ok":true}' })).toBe(true);
    await expect(promise).resolves.toEqual({ ok: true, text: '{"ok":true}' });
  });

  it("limits concurrent tasks per user", async () => {
    const first = await createRelayTask(baseTask);
    await createRelayTask(baseTask);
    await createRelayTask(baseTask);
    await expect(createRelayTask(baseTask)).rejects.toThrow("并发任务过多");
    expect(completeRelayTask(first.taskId, "test-user", { ok: false, error: "cancel" })).toBe(true);
    await expect(first.promise).resolves.toEqual({ ok: false, error: "cancel" });
  });
});
