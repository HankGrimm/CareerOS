import { USER_ADDED_QUOTE, type DraftConflict, type DraftItem, type DraftStatus } from "./draft-schema";
import { careerFactIdentity, detectCareerConflicts, type ExistingFactIdentity } from "./fact-identity";
import {
  careerFactDataSchema, getPointerValue, reviewableFieldPointers, type CareerSourceType,
} from "./fact-schema";
import { analyzeMissingFields, buildFollowUpQuestions, computeDraftStatus } from "./missing-fields";

/**
 * Server-side normalisation of a draft the user is reviewing (MIGRATION_PLAN.md §4.4 #10):
 * the client may only propose field statuses and edited values — identity keys, conflicts,
 * missing fields, follow-up questions and the draft status are always recomputed here.
 */
export class DraftValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DraftValidationError";
  }
}

export { USER_ADDED_QUOTE };

const CONFIRMED_STATUSES = new Set(["confirmed", "user-edited"]);

function conflictKey(conflict: DraftConflict): string {
  return `${conflict.type}|${conflict.factId}|${conflict.path ?? ""}`;
}

export function normalizeDraftForReview(input: {
  items: DraftItem[];
  sourceType: CareerSourceType;
  existing: ExistingFactIdentity[];
}): {
  items: DraftItem[];
  conflicts: DraftConflict[];
  missingFields: string[];
  questions: string[];
  status: DraftStatus;
} {
  const existingIds = new Set(input.existing.map((fact) => fact.id));
  const conflicts = new Map<string, DraftConflict>();
  const items: DraftItem[] = [];

  for (const item of input.items) {
    let data;
    try {
      data = careerFactDataSchema.parse(item.data);
    } catch {
      throw new DraftValidationError("草稿中的经历数据不合法，请重新生成草稿。");
    }
    if (data.kind !== item.kind) {
      throw new DraftValidationError("草稿中的经历类型与内容不一致，请重新生成草稿。");
    }
    if (item.targetFactId && !existingIds.has(item.targetFactId)) {
      throw new DraftValidationError("待修订的经历已不存在，请刷新后重试。");
    }

    const pointers = reviewableFieldPointers(data as unknown as Record<string, unknown>);
    const submitted = new Map(item.fields.map((field) => [field.path, field]));
    const fields = pointers.map((path) => {
      const field = submitted.get(path);
      // The client can never claim "ai-inferred": only the extractor may set it.
      const status = field?.status === "ai-inferred" ? "pending" : field?.status ?? "pending";
      if (input.sourceType === "AI_INFERENCE" && CONFIRMED_STATUSES.has(status)) {
        throw new DraftValidationError("仅来自 AI 推断的内容不能直接确认，请改为手工录入或补充原文。");
      }
      return {
        path,
        // data is authoritative; field.value is only a mirror for display and provenance.
        value: getPointerValue(data as unknown as Record<string, unknown>, path),
        status,
        quote: field?.quote?.trim() ? field.quote : USER_ADDED_QUOTE,
        ...(field?.confidence ? { confidence: field.confidence } : {}),
        conflictWith: field?.conflictWith ?? [],
      } satisfies DraftItem["fields"][number];
    });

    const identityKey = careerFactIdentity(data.kind, data);
    const found = detectCareerConflicts(data.kind, data, input.existing, item.targetFactId);
    for (const conflict of found) conflicts.set(conflictKey(conflict), conflict);

    const duplicate = !item.targetFactId ? found.find((conflict) => conflict.type === "duplicate") : undefined;
    items.push({
      tempId: item.tempId,
      kind: data.kind,
      data,
      fields,
      identityKey,
      ...(item.targetFactId ? { targetFactId: item.targetFactId } : {}),
      ...(duplicate ? { duplicateOf: duplicate.factId } : {}),
    });
  }

  const conflictList = [...conflicts.values()];
  const missingFields = analyzeMissingFields(items);
  const questions = buildFollowUpQuestions(items, missingFields);
  const hasConfirmed = items.some((item) => item.fields.some((field) => CONFIRMED_STATUSES.has(field.status)));

  return {
    items,
    conflicts: conflictList,
    missingFields,
    questions,
    status: computeDraftStatus(items, missingFields, hasConfirmed),
  };
}
