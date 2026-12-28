import { requireUserId } from "@/lib/auth/current-user";
import { claimRelayTask } from "@/lib/ai/relay-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const userId = await requireUserId();
    const task = await claimRelayTask(userId);
    return Response.json(
      { task, userId },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { message: error instanceof Error ? error.message : "无法获取本机 AI 任务。" },
      { status: error instanceof Error && error.message === "请先登录。" ? 401 : 500 },
    );
  }
}
