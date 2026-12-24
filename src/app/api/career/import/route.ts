import { z } from "zod";

import { parseJsonRequest } from "@/lib/api-request";
import { careerApiError } from "@/lib/career/api-helpers";
import { careerProfileDisabledResponse, careerProfileEnabled } from "@/lib/career/feature";
import { getImportSourceVersions, importFactsFromResume } from "@/lib/career/import-from-resume";

const importSchema = z.object({ resumeVersionId: z.string().optional() });

export async function GET() {
  if (!careerProfileEnabled()) return careerProfileDisabledResponse();
  try {
    return Response.json({ versions: await getImportSourceVersions() });
  } catch (error) {
    return careerApiError(error);
  }
}

export async function POST(request: Request) {
  if (!careerProfileEnabled()) return careerProfileDisabledResponse();
  const parsed = await parseJsonRequest(request, importSchema);
  if (!parsed.success) return parsed.response;
  try {
    return Response.json(await importFactsFromResume(parsed.data.resumeVersionId));
  } catch (error) {
    return careerApiError(error);
  }
}
