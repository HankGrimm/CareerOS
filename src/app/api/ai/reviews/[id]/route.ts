import { requireUserId } from "@/lib/auth/current-user";
import { readAiReview } from "@/lib/ai/review-history";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const userId = await requireUserId();
  const { id } = await context.params;
  const review = await readAiReview(id, userId);
  if (!review) return Response.json({ message: "评价不存在或已过期。" }, { status: 404 });
  return Response.json(review, { headers: { "Cache-Control": "no-store" } });
}
