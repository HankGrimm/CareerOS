import { AuthRequiredError } from "@/lib/auth/current-user";

import { CareerFactConflictError, CareerFactValidationError } from "./profile-repository";

export function careerApiError(error: unknown): Response {
  if (error instanceof AuthRequiredError) {
    return Response.json({ error: error.message }, { status: 401 });
  }
  if (error instanceof CareerFactConflictError) {
    return Response.json({ error: error.message }, { status: 409 });
  }
  if (error instanceof CareerFactValidationError) {
    return Response.json({ error: error.message }, { status: 422 });
  }
  console.error("[career-api]", error);
  return Response.json({ error: "操作失败，请稍后重试。" }, { status: 500 });
}
