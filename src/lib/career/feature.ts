export function careerProfileEnabled(): boolean {
  return process.env.CAREER_PROFILE_ENABLED !== "false";
}

export function careerProfileDisabledResponse(): Response {
  return Response.json({ error: "职业画像功能未启用。" }, { status: 404 });
}
