import { parseJsonRequest } from "@/lib/api-request";
import { careerApiError } from "@/lib/career/api-helpers";
import { createDraftSchema } from "@/lib/career/draft-schema";
import { careerProfileDisabledResponse, careerProfileEnabled } from "@/lib/career/feature";
import { createStoryDraft, listStoryDrafts } from "@/lib/career/storyteller-repository";

export async function GET() {
  if (!careerProfileEnabled()) return careerProfileDisabledResponse();
  try {
    return Response.json({ drafts: await listStoryDrafts() });
  } catch (error) {
    return careerApiError(error);
  }
}

export async function POST(request: Request) {
  if (!careerProfileEnabled()) return careerProfileDisabledResponse();
  const parsed = await parseJsonRequest(request, createDraftSchema);
  if (!parsed.success) return parsed.response;
  try {
    const result = await createStoryDraft(parsed.data);
    if (!result.extracted) return Response.json({ error: result.message, draft: null }, { status: 503 });
    return Response.json({ draft: result.draft, message: result.message }, { status: 201 });
  } catch (error) {
    return careerApiError(error);
  }
}
