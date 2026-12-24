import { z } from "zod";

import { parseJsonRequest } from "@/lib/api-request";
import { careerApiError } from "@/lib/career/api-helpers";
import { careerProfileDisabledResponse, careerProfileEnabled } from "@/lib/career/feature";
import { getCareerFact, restoreCareerFactVersion } from "@/lib/career/profile-repository";

const restoreSchema = z.object({ version: z.number().int().positive() });

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  if (!careerProfileEnabled()) return careerProfileDisabledResponse();
  try {
    const { id } = await context.params;
    const fact = await getCareerFact(id);
    if (!fact) return Response.json({ error: "未找到这条经历。" }, { status: 404 });
    return Response.json({ versions: fact.versions });
  } catch (error) {
    return careerApiError(error);
  }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!careerProfileEnabled()) return careerProfileDisabledResponse();
  const { id } = await context.params;
  const parsed = await parseJsonRequest(request, restoreSchema);
  if (!parsed.success) return parsed.response;
  try {
    const fact = await restoreCareerFactVersion(id, parsed.data.version);
    if (!fact) return Response.json({ error: "未找到指定版本。" }, { status: 404 });
    return Response.json({ fact });
  } catch (error) {
    return careerApiError(error);
  }
}
