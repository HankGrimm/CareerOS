import { z } from "zod";

import { careerFactDataSchema, careerFactKindSchema } from "./fact-schema";

export const draftFieldStatusSchema = z.enum([
  "ai-inferred", "pending", "confirmed", "user-edited", "rejected",
]);
export type DraftFieldStatus = z.infer<typeof draftFieldStatusSchema>;

/** Placeholder provenance for values the user typed themselves (no source quote exists). */
export const USER_ADDED_QUOTE = "（用户补充，未附原文摘录）";

export const draftFieldSchema = z.object({
  path: z.string().min(1),
  value: z.unknown(),
  status: draftFieldStatusSchema,
  quote: z.string().min(1, "每个抽取字段都必须提供原文摘录（quote）。"),
  confidence: z.enum(["high", "medium", "low"]).optional(),
  conflictWith: z.array(z.string()).default([]),
});
export type DraftField = z.infer<typeof draftFieldSchema>;

export const draftItemSchema = z.object({
  tempId: z.string().min(1),
  kind: careerFactKindSchema,
  targetFactId: z.string().optional(),
  data: careerFactDataSchema,
  fields: z.array(draftFieldSchema),
  identityKey: z.string(),
  duplicateOf: z.string().optional(),
});
export type DraftItem = z.infer<typeof draftItemSchema>;

export const draftConflictSchema = z.object({
  type: z.enum(["duplicate", "field-mismatch", "timeline-overlap", "number-mismatch"]),
  factId: z.string(),
  path: z.string().optional(),
  draftValue: z.unknown().optional(),
  existingValue: z.unknown().optional(),
  note: z.string().default(""),
});
export type DraftConflict = z.infer<typeof draftConflictSchema>;

export const extractionResultSchema = z.object({
  items: z.array(draftItemSchema),
  missingFields: z.array(z.string()),
  questions: z.array(z.string()),
});
export type ExtractionResult = z.infer<typeof extractionResultSchema>;

export const draftStatusSchema = z.enum([
  "EXTRACTING", "AWAITING_INFO", "AWAITING_CONFIRM", "PARTIALLY_CONFIRMED", "COMMITTED", "ABANDONED",
]);
export type DraftStatus = z.infer<typeof draftStatusSchema>;

export const createDraftSchema = z.object({
  sourceText: z.string().min(1).max(30000),
  // AI_INFERENCE / EXTERNAL_EVIDENCE are never client-selectable: a draft must come from
  // something the user actually said, pasted or imported.
  sourceType: z.enum(["USER_NARRATION", "MANUAL_ENTRY", "RESUME_IMPORT", "INTERVIEW_ANSWER"])
    .default("USER_NARRATION"),
  threadId: z.string().optional(),
  messageId: z.string().optional(),
  interviewSessionId: z.string().optional(),
  questionId: z.string().optional(),
  resumeVersionId: z.string().optional(),
  kindHint: careerFactKindSchema.optional(),
  targetFactId: z.string().optional(),
});

export const patchDraftSchema = z.object({
  // Only abandoning is client-controlled; every other status is derived server-side.
  status: z.literal("ABANDONED").optional(),
  items: z.array(draftItemSchema).optional(),
  expectedUpdatedAt: z.string().optional(),
});
