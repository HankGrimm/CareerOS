import { z } from "zod";

import { parseJsonRequest } from "@/lib/api-request";
import { careerApiError } from "@/lib/career/api-helpers";
import { DraftCommitError, commitCareerFacts } from "@/lib/career/commit";
import { careerProfileDisabledResponse, careerProfileEnabled } from "@/lib/career/feature";

const commitSchema = z.object({
  idempotencyKey: z.string().min(8).max(128),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!careerProfileEnabled()) return careerProfileDisabledResponse();
  const { id } = await context.params;
  const parsed = await parseJsonRequest(request, commitSchema);
  if (!parsed.success) return parsed.response;
  try {
    const result = await commitCareerFacts(id, parsed.data.idempotencyKey);
    return Response.json(result, { status: result.idempotent ? 200 : 201 });
  } catch (error) {
    if (error instanceof DraftCommitError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    return careerApiError(error);
  }
}
