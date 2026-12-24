import { z } from "zod";

import { parseJsonRequest } from "@/lib/api-request";
import { careerApiError } from "@/lib/career/api-helpers";
import { careerProfileDisabledResponse, careerProfileEnabled } from "@/lib/career/feature";
import { careerFieldStatusSchema } from "@/lib/career/fact-schema";
import { getCareerFact, softDeleteCareerFact, updateCareerFactFields } from "@/lib/career/profile-repository";

const patchSchema = z.object({
  expectedUpdatedAt: z.iso.datetime().optional(),
  fields: z.array(z.object({
    path: z.string().min(1),
    status: careerFieldStatusSchema,
    value: z.unknown().optional(),
    note: z.string().optional(),
  })).min(1),
});

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  if (!careerProfileEnabled()) return careerProfileDisabledResponse();
  try {
    const { id } = await context.params;
    const fact = await getCareerFact(id);
    if (!fact) return Response.json({ error: "未找到这条经历。" }, { status: 404 });
    return Response.json({ fact });
  } catch (error) {
    return careerApiError(error);
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!careerProfileEnabled()) return careerProfileDisabledResponse();
  const { id } = await context.params;
  const parsed = await parseJsonRequest(request, patchSchema);
  if (!parsed.success) return parsed.response;
  try {
    const fact = await updateCareerFactFields(
      id,
      parsed.data.fields,
      parsed.data.expectedUpdatedAt ? new Date(parsed.data.expectedUpdatedAt) : undefined,
    );
    if (!fact) return Response.json({ error: "未找到这条经历。" }, { status: 404 });
    return Response.json({ fact });
  } catch (error) {
    return careerApiError(error);
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  if (!careerProfileEnabled()) return careerProfileDisabledResponse();
  try {
    const { id } = await context.params;
    const deleted = await softDeleteCareerFact(id);
    if (!deleted) return Response.json({ error: "未找到这条经历。" }, { status: 404 });
    return Response.json({ ok: true });
  } catch (error) {
    return careerApiError(error);
  }
}
