import { z } from "zod";

import { parseJsonRequest } from "@/lib/api-request";
import { careerApiError } from "@/lib/career/api-helpers";
import { careerProfileDisabledResponse, careerProfileEnabled } from "@/lib/career/feature";
import { careerFieldStatusSchema } from "@/lib/career/fact-schema";
import { createGrowthEntry, listGrowthEntries } from "@/lib/career/profile-repository";

const createGrowthSchema = z.object({
  occurredAt: z.string().min(1),
  kind: z.string().min(1),
  title: z.string().min(1),
  content: z.string().optional(),
  relatedFactId: z.string().optional(),
  status: careerFieldStatusSchema.optional(),
});

export async function GET() {
  if (!careerProfileEnabled()) return careerProfileDisabledResponse();
  try {
    return Response.json({ records: await listGrowthEntries() });
  } catch (error) {
    return careerApiError(error);
  }
}

export async function POST(request: Request) {
  if (!careerProfileEnabled()) return careerProfileDisabledResponse();
  const parsed = await parseJsonRequest(request, createGrowthSchema);
  if (!parsed.success) return parsed.response;
  try {
    return Response.json({ entry: await createGrowthEntry(parsed.data) }, { status: 201 });
  } catch (error) {
    return careerApiError(error);
  }
}
