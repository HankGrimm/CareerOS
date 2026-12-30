import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";

import { prisma } from "@/lib/db";
import { hashPassword } from "@/lib/auth/password";

let bootstrapPromise: Promise<void> | null = null;

async function claimUnownedRows(userId: string): Promise<void> {
  // userId is given explicitly on every call, so the scoping extension leaves these
  // queries alone and legacy rows with a null owner can still be adopted by the admin.
  const where = { userId: null };
  const data = { userId };
  await Promise.all([
    prisma.resume.updateMany({ where, data }),
    prisma.resumeVersion.updateMany({ where, data }),
    prisma.job.updateMany({ where, data }),
    prisma.application.updateMany({ where, data }),
    prisma.interviewSession.updateMany({ where, data }),
    prisma.interviewPreparation.updateMany({ where, data }),
    prisma.settings.updateMany({ where, data }),
    prisma.agentThread.updateMany({ where, data }),
    prisma.trashSnapshot.updateMany({ where, data }),
    prisma.careerProfile.updateMany({ where, data }),
    prisma.careerFact.updateMany({ where, data }),
    prisma.careerFactField.updateMany({ where, data }),
    prisma.careerFactSource.updateMany({ where, data }),
    prisma.careerFactVersion.updateMany({ where, data }),
    prisma.careerEvidence.updateMany({ where, data }),
    prisma.careerFactEvidence.updateMany({ where, data }),
    prisma.careerPreference.updateMany({ where, data }),
    prisma.growthEntry.updateMany({ where, data }),
    prisma.careerStoryDraft.updateMany({ where, data }),
    prisma.aiJob.updateMany({ where, data }),
    prisma.aiReview.updateMany({ where, data }),
  ]);
}

/**
 * Creates the initial admin account on first boot and assigns all pre-existing
 * single-user data to it. Existing resumes / jobs / applications / interviews
 * are never modified beyond setting their owner.
 */
export async function ensureBootstrapAdmin(): Promise<void> {
  if (bootstrapPromise) return bootstrapPromise;
  bootstrapPromise = (async () => {
    const firstUser = await prisma.user.findFirst({ orderBy: { createdAt: "asc" } });
    if (firstUser) {
      await claimUnownedRows(firstUser.id);
      return;
    }

    const email = process.env.LUJIE_ADMIN_EMAIL?.trim() || "admin@careeros.local";
    const configuredPassword = process.env.LUJIE_ADMIN_PASSWORD?.trim();
    const password = configuredPassword || randomBytes(12).toString("base64url");
    const admin = await prisma.user.create({
      data: { email, passwordHash: hashPassword(password), name: "管理员" },
    });

    if (!configuredPassword) {
      const content = `CareerOS 初始管理员账号\n邮箱: ${email}\n密码: ${password}\n请登录后尽快修改密码或妥善保管。\n`;
      try {
        await writeFile("/data/admin-credentials.txt", content, { mode: 0o600 });
      } catch (error) {
        console.error("[CareerOS] 无法写入 /data/admin-credentials.txt", error);
      }
      console.log(`[CareerOS] 已创建初始管理员 ${email}，凭据位于 /data/admin-credentials.txt`);
    }

    await claimUnownedRows(admin.id);
  })().catch((error) => {
    bootstrapPromise = null;
    throw error;
  });
  return bootstrapPromise;
}
