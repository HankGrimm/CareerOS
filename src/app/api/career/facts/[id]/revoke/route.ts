import { z } from "zod";

import { parseJsonRequest } from "@/lib/api-request";
import { careerApiError } from "@/lib/career/api-helpers";
import { careerProfileDisabledResponse, careerProfileEnabled } from "@/lib/career/feature";
import { revokeCareerFact } from "@/lib/career/profile-repository";

const revokeSchema = z.object({ expectedUpdatedAt: z.iso.datetime().optional() });

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!careerProfileEnabled()) return careerProfileDisabledResponse();
  const { id } = await context.params;
  const parsed = await parseJsonRequest(request, revokeSchema);
  if (!parsed.success) return parsed.response;
  try {
    const fact = await revokeCareerFact(
      id,
      parsed.data.expectedUpdatedAt ? new Date(parsed.data.expectedUpdatedAt) : undefined,
    );
    if (!fact) return Response.json({ error: "未找到这条经历。" }, { status: 404 });
    return Response.json({ fact });
  } catch (error) {
    return careerApiError(error);
  }
}
