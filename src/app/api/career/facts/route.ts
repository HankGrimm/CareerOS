import { z } from "zod";

import { parseJsonRequest } from "@/lib/api-request";
import { careerApiError } from "@/lib/career/api-helpers";
import { careerProfileDisabledResponse, careerProfileEnabled } from "@/lib/career/feature";
import { careerFactDataSchema, careerFactKindSchema, careerFactStatusSchema, careerFieldStatusSchema, careerSourceTypeSchema } from "@/lib/career/fact-schema";
import { createCareerFact, listCareerFacts } from "@/lib/career/profile-repository";

const createFactSchema = z.object({
  kind: careerFactKindSchema,
  data: careerFactDataSchema,
  status: careerFactStatusSchema.optional(),
  source: z.object({
    type: careerSourceTypeSchema,
    refType: z.string().optional(),
    refId: z.string().optional(),
    quote: z.string().optional(),
    note: z.string().optional(),
  }),
  initialFieldStatus: careerFieldStatusSchema.optional(),
  sortOrder: z.number().int().optional(),
});

export async function GET(request: Request) {
  if (!careerProfileEnabled()) return careerProfileDisabledResponse();
  try {
    const url = new URL(request.url);
    const kindParam = url.searchParams.get("kind");
    const statusParam = url.searchParams.get("status");
    const result = await listCareerFacts({
      kind: kindParam ? careerFactKindSchema.parse(kindParam) : undefined,
      status: statusParam ? careerFactStatusSchema.parse(statusParam) : undefined,
      q: url.searchParams.get("q") ?? undefined,
      limit: Number(url.searchParams.get("limit") ?? 20),
      offset: Number(url.searchParams.get("offset") ?? 0),
    });
    return Response.json(result);
  } catch (error) {
    return careerApiError(error);
  }
}

export async function POST(request: Request) {
  if (!careerProfileEnabled()) return careerProfileDisabledResponse();
  const parsed = await parseJsonRequest(request, createFactSchema);
  if (!parsed.success) return parsed.response;
  try {
    const fact = await createCareerFact(parsed.data);
    return Response.json({ fact }, { status: 201 });
  } catch (error) {
    return careerApiError(error);
  }
}
