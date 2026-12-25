import { runAiObjectTask } from "@/lib/ai/tasks";
import { getEffectiveAiRuntimeSettings } from "@/lib/repository";

import { extractionResultSchema, type DraftConflict, type DraftItem } from "./draft-schema";
import { careerFactIdentity, detectCareerConflicts, type ExistingFactIdentity } from "./fact-identity";
import type { CareerFactKind, CareerSourceType } from "./fact-schema";
import { EXTRACTION_SYSTEM, buildExtractionPrompt } from "./extraction-prompt";
import { analyzeMissingFields, buildFollowUpQuestions } from "./missing-fields";

export interface ExtractionOutcome {
  ok: boolean;
  message: string;
  items: DraftItem[];
  conflicts: DraftConflict[];
  missingFields: string[];
  questions: string[];
}

export async function extractCareerDraft(input: {
  sourceText: string;
  sourceType: CareerSourceType;
  kindHint?: CareerFactKind;
  targetFactId?: string;
  existingFacts?: ExistingFactIdentity[];
}): Promise<ExtractionOutcome> {
  const settings = await getEffectiveAiRuntimeSettings();
  const existing = input.existingFacts ?? [];
  const existingSummary = existing.slice(0, 20)
    .map((fact) => `- ${fact.kind} | ${fact.title} | ${fact.identityKey}`)
    .join("\n");

  const result = await runAiObjectTask({
    settings,
    schema: extractionResultSchema,
    system: EXTRACTION_SYSTEM,
    prompt: buildExtractionPrompt({
      sourceText: input.sourceText,
      kindHint: input.kindHint,
      targetFactId: input.targetFactId,
      existingSummary,
    }),
    fallback: { items: [], missingFields: [], questions: [] },
    taskLabel: "职业经历抽取",
  });

  // Fallback = zero drafts; never fabricate facts from rules (CAREER_STORYTELLER_DESIGN.md T6).
  if (result.source !== "ai") {
    return { ok: false, message: result.message, items: [], conflicts: [], missingFields: [], questions: [] };
  }

  const items: DraftItem[] = [];
  const conflicts: DraftConflict[] = [];
  for (const item of result.data.items.slice(0, 3)) {
    const normalized: DraftItem = {
      ...item,
      // Never trust model-supplied confirmation status.
      fields: item.fields.map((field) => ({ ...field, status: "pending" as const })),
      identityKey: careerFactIdentity(item.kind, item.data),
      targetFactId: input.targetFactId ?? item.targetFactId,
    };
    const found = detectCareerConflicts(normalized.kind, normalized.data, existing, normalized.targetFactId);
    conflicts.push(...found);
    if (!normalized.targetFactId && found.some((c) => c.type === "duplicate")) {
      normalized.duplicateOf = found.find((c) => c.type === "duplicate")?.factId;
    }
    items.push(normalized);
  }

  const missingFields = analyzeMissingFields(items);
  const questions = buildFollowUpQuestions(items, missingFields);
  return { ok: true, message: result.message, items, conflicts, missingFields, questions };
}
