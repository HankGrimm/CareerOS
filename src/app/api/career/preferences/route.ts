import { z } from "zod";

import { parseJsonRequest } from "@/lib/api-request";
import { careerApiError } from "@/lib/career/api-helpers";
import { careerProfileDisabledResponse, careerProfileEnabled } from "@/lib/career/feature";
import { careerFieldStatusSchema } from "@/lib/career/fact-schema";
import { createCareerPreference, listCareerPreferences } from "@/lib/career/profile-repository";

const createPreferenceSchema = z.object({
  category: z.string().min(1),
  value: z.string().min(1),
  priority: z.number().int().optional(),
  status: careerFieldStatusSchema.optional(),
  note: z.string().optional(),
});

export async function GET() {
  if (!careerProfileEnabled()) return careerProfileDisabledResponse();
  try {
    return Response.json({ records: await listCareerPreferences() });
  } catch (error) {
    return careerApiError(error);
  }
}

export async function POST(request: Request) {
  if (!careerProfileEnabled()) return careerProfileDisabledResponse();
  const parsed = await parseJsonRequest(request, createPreferenceSchema);
  if (!parsed.success) return parsed.response;
  try {
    return Response.json({ preference: await createCareerPreference(parsed.data) }, { status: 201 });
  } catch (error) {
    return careerApiError(error);
  }
}
