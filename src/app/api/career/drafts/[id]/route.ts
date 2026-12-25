import { parseJsonRequest } from "@/lib/api-request";
import { careerApiError } from "@/lib/career/api-helpers";
import { patchDraftSchema } from "@/lib/career/draft-schema";
import { careerProfileDisabledResponse, careerProfileEnabled } from "@/lib/career/feature";
import { abandonStoryDraft, getStoryDraft, patchStoryDraft } from "@/lib/career/storyteller-repository";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  if (!careerProfileEnabled()) return careerProfileDisabledResponse();
  try {
    const { id } = await context.params;
    const draft = await getStoryDraft(id);
    if (!draft) return Response.json({ error: "未找到这份草稿。" }, { status: 404 });
    return Response.json({ draft });
  } catch (error) {
    return careerApiError(error);
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!careerProfileEnabled()) return careerProfileDisabledResponse();
  const { id } = await context.params;
  const parsed = await parseJsonRequest(request, patchDraftSchema);
  if (!parsed.success) return parsed.response;
  try {
    const draft = await patchStoryDraft(id, parsed.data);
    if (!draft) return Response.json({ error: "未找到这份草稿。" }, { status: 404 });
    return Response.json({ draft });
  } catch (error) {
    return careerApiError(error);
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  if (!careerProfileEnabled()) return careerProfileDisabledResponse();
  try {
    const { id } = await context.params;
    const abandoned = await abandonStoryDraft(id);
    if (!abandoned) return Response.json({ error: "未找到可放弃的草稿。" }, { status: 404 });
    return Response.json({ ok: true });
  } catch (error) {
    return careerApiError(error);
  }
}
