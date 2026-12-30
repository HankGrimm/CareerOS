import { requireUserId } from "@/lib/auth/current-user";
import { readAiJob } from "@/lib/ai/job-queue";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const userId = await requireUserId();
  const { id } = await context.params;
  const job = await readAiJob(id, userId);
  if (!job) return Response.json({ message: "任务不存在或已过期。" }, { status: 404 });
  return Response.json(job, { headers: { "Cache-Control": "no-store" } });
}
