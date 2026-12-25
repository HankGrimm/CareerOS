import type { DraftConflict, DraftItem } from "./draft-schema";
import {
  missingRequiredFields,
  parseFactData,
  reviewableFieldPointers,
  type CareerSourceType,
} from "./fact-schema";

/**
 * Pure commit gates (no Prisma, no request scope) so the three gates can be unit tested.
 * See CAREER_STORYTELLER_DESIGN.md §5.1 and MIGRATION_PLAN.md §4.4.
 */
export class DraftCommitError extends Error {
  constructor(message: string, public readonly status = 422) {
    super(message);
    this.name = "DraftCommitError";
  }
}

/** timeline-overlap is advisory only (CAREER_PROFILE_DESIGN.md D11). */
export const BLOCKING_CONFLICT_TYPES = new Set(["duplicate", "field-mismatch", "number-mismatch"]);

const CONFIRMED_DRAFT_STATUSES = new Set(["confirmed", "user-edited"]);

export function isFieldConfirmed(item: DraftItem, path: string): boolean {
  const field = item.fields.find((entry) => entry.path === path);
  return Boolean(field && CONFIRMED_DRAFT_STATUSES.has(field.status));
}

/**
 * A blocking conflict counts as resolved when the user explicitly chose to revise that
 * fact (the item carries `targetFactId`), or when the item was removed from the draft.
 * Everything else still blocks the whole batch.
 */
export function unresolvedBlockingConflicts(items: DraftItem[], conflicts: DraftConflict[]): DraftConflict[] {
  const targeted = new Set(items.map((item) => item.targetFactId).filter((id): id is string => Boolean(id)));
  return conflicts.filter((conflict) => BLOCKING_CONFLICT_TYPES.has(conflict.type) && !targeted.has(conflict.factId));
}

export function assertDraftCommittable(input: {
  items: DraftItem[];
  conflicts: DraftConflict[];
  sourceType: CareerSourceType;
}): void {
  if (input.items.length === 0) throw new DraftCommitError("草稿中没有可提交的事实。");

  // Gate ③: AI inference alone can never become a formal career fact.
  if (input.sourceType === "AI_INFERENCE") {
    throw new DraftCommitError("仅来自 AI 推断的内容不能提交为正式职业事实。");
  }

  // Gate ②: unresolved duplicates / mismatches block the batch.
  const blocking = unresolvedBlockingConflicts(input.items, input.conflicts);
  if (blocking.length > 0) {
    throw new DraftCommitError(`存在 ${blocking.length} 项未解决的冲突，请先选择保留哪个版本。`);
  }

  // Gate ①: every required field present, and every leaf field confirmed by the user.
  for (const item of input.items) {
    let data;
    try {
      data = parseFactData(item.data);
    } catch {
      throw new DraftCommitError("草稿中的经历数据不合法，请重新生成草稿。");
    }
    const missing = missingRequiredFields(data as unknown as Partial<Record<string, unknown>>, data.kind);
    if (missing.length > 0) throw new DraftCommitError(`必填字段尚未填写：${missing.join(", ")}`);

    for (const path of reviewableFieldPointers(data as unknown as Record<string, unknown>)) {
      if (!isFieldConfirmed(item, path)) {
        throw new DraftCommitError(`字段 ${path} 尚未由用户确认，整批拒绝提交。`);
      }
    }
  }
}
