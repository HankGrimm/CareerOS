import { requireUserId } from "@/lib/auth/current-user";
import { listAiReviews } from "@/lib/ai/review-history";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const userId = await requireUserId();
  const reviews = await listAiReviews(userId);
  return Response.json({ reviews }, { headers: { "Cache-Control": "no-store" } });
}
