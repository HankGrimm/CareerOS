import { z } from "zod";

import { requireUserId } from "@/lib/auth/current-user";
import { completeRelayTask } from "@/lib/ai/relay-store";

export const runtime = "nodejs";

const resultSchema = z.object({
  taskId: z.string().min(1),
  ok: z.boolean(),
  text: z.string().optional(),
  error: z.string().optional(),
});

export async function POST(request: Request) {
  try {
    const userId = await requireUserId();
    const parsed = resultSchema.parse(await request.json());
    const outcome = parsed.ok
      ? { ok: true as const, text: parsed.text ?? "" }
      : { ok: false as const, error: parsed.error || "本机 AI 调用失败。" };
    const accepted = completeRelayTask(parsed.taskId, userId, outcome);
    if (!accepted) {
      return Response.json({ message: "任务不存在或已过期。" }, { status: 404 });
    }
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json(
      { message: error instanceof Error ? error.message : "无法提交本机 AI 结果。" },
      { status: error instanceof Error && error.message === "请先登录。" ? 401 : 400 },
    );
  }
}
