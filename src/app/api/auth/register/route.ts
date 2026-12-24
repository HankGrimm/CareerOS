import { z } from "zod";

import { ensureBootstrapAdmin } from "@/lib/auth/bootstrap";
import { hashPassword } from "@/lib/auth/password";
import { createSession, isSecureRequest } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { parseJsonRequest } from "@/lib/api-request";

const registerSchema = z.object({
  email: z.string().trim().toLowerCase().email("请输入有效的邮箱地址。").max(200),
  password: z.string().min(8, "密码至少 8 位。").max(200),
  name: z.string().trim().max(80).optional(),
});

export async function POST(request: Request) {
  await ensureBootstrapAdmin();
  const parsed = await parseJsonRequest(request, registerSchema);
  if (!parsed.success) return parsed.response;

  const existing = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  if (existing) {
    return Response.json({ error: "该邮箱已注册，请直接登录。" }, { status: 409 });
  }

  const user = await prisma.user.create({
    data: {
      email: parsed.data.email,
      passwordHash: hashPassword(parsed.data.password),
      name: parsed.data.name || "",
    },
  });
  // New accounts start with an empty workspace (no sample-data ID collisions).
  await prisma.settings.create({ data: { userId: user.id, sampleDataCleared: true } });
  await createSession(user.id, isSecureRequest(request));
  return Response.json({ user: { id: user.id, email: user.email, name: user.name } }, { status: 201 });
}
