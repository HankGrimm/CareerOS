import { careerApiError } from "@/lib/career/api-helpers";
import { careerProfileDisabledResponse, careerProfileEnabled } from "@/lib/career/feature";
import { getProfileOverview } from "@/lib/career/profile-repository";

export async function GET() {
  if (!careerProfileEnabled()) return careerProfileDisabledResponse();
  try {
    return Response.json(await getProfileOverview());
  } catch (error) {
    return careerApiError(error);
  }
}
