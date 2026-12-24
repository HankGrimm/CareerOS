import { normalizeCompanyIdentity } from "@/lib/career-library";

import { factDates, type CareerFactData, type CareerFactKind } from "./fact-schema";

export type CareerConflictType = "duplicate" | "field-mismatch" | "timeline-overlap" | "number-mismatch";

export interface CareerConflict {
  type: CareerConflictType;
  factId: string;
  path?: string;
  draftValue?: unknown;
  existingValue?: unknown;
  note: string;
}

export interface ExistingFactIdentity {
  id: string;
  kind: CareerFactKind;
  identityKey: string;
  data: CareerFactData;
  title: string;
}

function normalizeFactKey(value: string | undefined): string {
  return String(value ?? "").normalize("NFKC").trim().toLocaleLowerCase().replace(/\s+/g, " ");
}

function identity(...parts: string[]): string {
  return parts.map(normalizeFactKey).join("\u0000");
}

/** Stable dedupe key. Mirrors factIdentity() in src/lib/ai-service.ts:446-448. */
export function careerFactIdentity(kind: CareerFactKind, data: CareerFactData): string {
  switch (data.kind) {
    case "EDUCATION":
      return identity("EDUCATION", data.school, data.degree, data.major, data.start, data.end);
    case "WORK":
    case "INTERNSHIP":
      return identity(kind, normalizeCompanyIdentity(data.company), data.role, data.start, data.end);
    case "PROJECT":
      return identity("PROJECT", data.name, data.role);
    case "COMPETITION":
      return identity("COMPETITION", data.name, data.organizer ?? "", data.date ?? "");
    case "AWARD":
      return identity("AWARD", data.name, data.issuer ?? "", data.date ?? "");
    case "SKILL":
      return identity("SKILL", data.name);
    case "COURSE":
      return identity("COURSE", data.name, data.organizer ?? "");
    case "VOLUNTEER":
      return identity("VOLUNTEER", data.organization, data.role);
    case "OTHER":
      return identity("OTHER", data.title);
  }
}

export function identityForData(data: CareerFactData): string {
  return careerFactIdentity(data.kind, data);
}

function compareScalar(a: unknown, b: unknown): boolean {
  return normalizeFactKey(typeof a === "string" ? a : a === undefined || a === null ? "" : JSON.stringify(a))
    === normalizeFactKey(typeof b === "string" ? b : b === undefined || b === null ? "" : JSON.stringify(b));
}

const NUMBER_TOKEN = /\d+(?:\.\d+)?%?/g;

function extractNumbers(value: unknown): string[] {
  const text = Array.isArray(value) ? value.map((v) => String(v)).join(" ") : String(value ?? "");
  return text.match(NUMBER_TOKEN) ?? [];
}

/** Server-side deterministic duplicate and conflict detection (never delegated to the model). */
export function detectCareerConflicts(
  kind: CareerFactKind,
  data: CareerFactData,
  existing: ExistingFactIdentity[],
  targetFactId?: string,
): CareerConflict[] {
  const key = careerFactIdentity(kind, data);
  const sameIdentity = existing.filter((fact) => fact.identityKey === key || fact.id === targetFactId);
  const conflicts: CareerConflict[] = [];

  for (const match of sameIdentity) {
    const candidate = data as unknown as Record<string, unknown>;
    const stored = match.data as unknown as Record<string, unknown>;
    const differing: string[] = [];
    const numberMismatch: string[] = [];
    for (const [field, value] of Object.entries(candidate)) {
      if (field === "kind" || field === "highlights") continue;
      const existingValue = stored[field];
      if (!compareScalar(value, existingValue)) {
        differing.push(`/${field}`);
        if (extractNumbers(value).some((n) => !extractNumbers(existingValue).includes(n))) {
          numberMismatch.push(`/${field}`);
        }
      }
    }

    if (differing.length === 0) {
      conflicts.push({ type: "duplicate", factId: match.id, note: `已有相同经历：${match.title}` });
      continue;
    }
    for (const path of differing) {
      conflicts.push({
        type: numberMismatch.includes(path) ? "number-mismatch" : "field-mismatch",
        factId: match.id,
        path,
        draftValue: candidate[path],
        existingValue: stored[path],
        note: `与已有经历「${match.title}」的 ${path} 不一致，请确认以哪个为准`,
      });
    }
  }

  // Timeline overlap is advisory only (CAREER_PROFILE_DESIGN.md D11).
  const candidateDates = factDates(data);
  if (candidateDates.startDate && (kind === "WORK" || kind === "INTERNSHIP" || kind === "EDUCATION")) {
    for (const fact of existing) {
      if (fact.id === sameIdentity[0]?.id) continue;
      if (fact.kind !== kind) continue;
      const dates = factDates(fact.data);
      if (!dates.startDate) continue;
      const overlaps = candidateDates.startDate <= (dates.endDate || "9999") && (candidateDates.endDate || "9999") >= dates.startDate;
      if (overlaps) {
        conflicts.push({
          type: "timeline-overlap",
          factId: fact.id,
          note: `与「${fact.title}」的时间区间重叠，可能是兼职或并行经历，请核对`,
        });
      }
    }
  }

  return conflicts;
}
