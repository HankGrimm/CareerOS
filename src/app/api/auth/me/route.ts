import { getCurrentUserId } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) return Response.json({ user: null });
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return Response.json({ user: null });
  return Response.json({ user: { id: user.id, email: user.email, name: user.name } });
}
