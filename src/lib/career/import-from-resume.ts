import { requireUserId } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { resumeContentSchema } from "@/lib/resume-content";

import { careerFactIdentity } from "./fact-identity";
import { factDates, factFieldPointers, factTitle, parseFactData, type CareerFactData } from "./fact-schema";
import { createCareerFact } from "./profile-repository";

interface ExtractedItem {
  data: CareerFactData;
  quote: string;
}

/** Deterministic reverse import: every imported fact/field stays PENDING with verbatim quote. */
export async function importFactsFromResume(resumeVersionId?: string) {
  const userId = await requireUserId();
  const version = resumeVersionId
    ? await prisma.resumeVersion.findFirst({ where: { id: resumeVersionId, deletedAt: null } })
    : await prisma.resumeVersion.findFirst({ where: { jobId: null, deletedAt: null }, orderBy: { updatedAt: "desc" } });
  if (!version) return { versionId: null, created: 0, skipped: 0, total: 0 };

  const content = resumeContentSchema.parse(version.content);
  const items: ExtractedItem[] = [];
  const push = (data: CareerFactData, original: unknown) => {
    items.push({ data, quote: JSON.stringify(original) });
  };

  for (const edu of content.education) {
    push({
      kind: "EDUCATION",
      school: edu.school, degree: edu.degree, major: edu.major,
      gpa: edu.gpa || undefined, start: edu.start, end: edu.end,
      highlights: edu.highlights ?? [],
    }, edu);
  }
  for (const exp of content.experiences) {
    push({
      kind: "WORK",
      company: exp.company, role: exp.role, start: exp.start, end: exp.end,
      highlights: exp.highlights ?? [],
    }, exp);
  }
  for (const intern of content.internships) {
    push({
      kind: "INTERNSHIP",
      company: intern.company, role: intern.role, start: intern.start, end: intern.end,
      highlights: intern.highlights ?? [],
    }, intern);
  }
  for (const project of content.projects) {
    push({
      kind: "PROJECT",
      name: project.name, role: project.role,
      highlights: project.highlights ?? [],
    }, project);
  }
  for (const skill of content.skills) {
    push({ kind: "SKILL", name: skill }, skill);
  }
  for (const award of content.awards) {
    push({ kind: "AWARD", name: award }, award);
  }

  const existing = await prisma.careerFact.findMany({
    where: { deletedAt: null, userId },
    select: { identityKey: true },
  });
  const known = new Set(existing.map((f) => f.identityKey));
  let created = 0;
  let skipped = 0;

  for (const item of items) {
    const data = parseFactData(item.data);
    const key = careerFactIdentity(data.kind, data);
    if (known.has(key)) {
      skipped += 1;
      continue;
    }
    // createCareerFact runs in a transaction and writes PENDING fields + source + version 1.
    await createCareerFact({
      kind: data.kind,
      data,
      status: "PENDING",
      initialFieldStatus: "PENDING",
      source: { type: "RESUME_IMPORT", refType: "resumeVersion", refId: version.id, quote: item.quote },
    });
    known.add(key);
    created += 1;
  }

  return { versionId: version.id, created, skipped, total: items.length };
}

export async function getImportSourceVersions() {
  return prisma.resumeVersion.findMany({
    where: { jobId: null, deletedAt: null },
    orderBy: { updatedAt: "desc" },
    select: { id: true, name: true, summary: true, updatedAt: true },
    take: 20,
  });
}

export { factDates, factFieldPointers, factTitle };
