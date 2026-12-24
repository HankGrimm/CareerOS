import { z } from "zod";

import { ensureBootstrapAdmin } from "@/lib/auth/bootstrap";
import { verifyPassword } from "@/lib/auth/password";
import { createSession, isSecureRequest } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { parseJsonRequest } from "@/lib/api-request";

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email("请输入有效的邮箱地址。"),
  password: z.string().min(1, "请输入密码。"),
});

export async function POST(request: Request) {
  await ensureBootstrapAdmin();
  const parsed = await parseJsonRequest(request, loginSchema);
  if (!parsed.success) return parsed.response;

  const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
    return Response.json({ error: "邮箱或密码错误。" }, { status: 401 });
  }

  await createSession(user.id, isSecureRequest(request));
  return Response.json({ user: { id: user.id, email: user.email, name: user.name } });
}
