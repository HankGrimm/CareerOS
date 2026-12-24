import { z } from "zod";

import { parseJsonRequest } from "@/lib/api-request";
import { careerApiError } from "@/lib/career/api-helpers";
import { careerProfileDisabledResponse, careerProfileEnabled } from "@/lib/career/feature";
import { careerEvidenceKindSchema } from "@/lib/career/fact-schema";
import { createCareerEvidence, listCareerEvidences } from "@/lib/career/profile-repository";

const createEvidenceSchema = z.object({
  kind: careerEvidenceKindSchema,
  title: z.string().optional(),
  url: z.string().optional(),
  filePath: z.string().optional(),
  description: z.string().optional(),
  issuedAt: z.string().optional(),
  issuer: z.string().optional(),
  factIds: z.array(z.string()).optional(),
});

export async function GET() {
  if (!careerProfileEnabled()) return careerProfileDisabledResponse();
  try {
    return Response.json({ records: await listCareerEvidences() });
  } catch (error) {
    return careerApiError(error);
  }
}

export async function POST(request: Request) {
  if (!careerProfileEnabled()) return careerProfileDisabledResponse();
  const parsed = await parseJsonRequest(request, createEvidenceSchema);
  if (!parsed.success) return parsed.response;
  try {
    return Response.json({ evidence: await createCareerEvidence(parsed.data) }, { status: 201 });
  } catch (error) {
    return careerApiError(error);
  }
}
