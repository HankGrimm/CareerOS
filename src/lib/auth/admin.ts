import { prisma } from "@/lib/db";
import { AuthRequiredError, getCurrentUserId } from "@/lib/auth/current-user";

export function isAdminEmail(email: string) {
  const configured = process.env.LUJIE_ADMIN_EMAIL?.trim().toLowerCase();
  return email.toLowerCase() === (configured || "admin@careeros.local");
}

export async function requireAdminUser() {
  const userId = await getCurrentUserId();
  if (!userId) throw new AuthRequiredError();
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || !isAdminEmail(user.email)) {
    throw new AuthRequiredError("没有权限同步校招信息库。");
  }
  return user;
}
