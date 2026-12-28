import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { chinaDate, keepFreshCampusRecords, type CampusRecord } from "../campus";
import { parseCampusDataset } from "../campus-dataset.mjs";
import { readCampusDataset, writeCampusDataset } from "../campus-store";
import { campusIdentityKey, campusSourceRecordId } from "./identity";
import { buildCampusDataset, mergeCampusRecords, parseHttpUrl, parsePotatoDate, parseTargets, splitList } from "./parse-potato";

const TEXT_LIMIT = 6000;
export const INGEST_MAX_RECORDS = 200;

const ingestItemSchema = z.object({
  company: z.string().trim().min(1).max(TEXT_LIMIT),
  positions: z.string().trim().min(1).max(TEXT_LIMIT),
  location: z.string().trim().max(TEXT_LIMIT).optional().default(""),
  companyType: z.string().trim().max(TEXT_LIMIT).optional().default(""),
  industry: z.string().trim().max(TEXT_LIMIT).optional().default(""),
  recruitmentTypes: z.array(z.string().trim().min(1).max(TEXT_LIMIT)).max(20).optional(),
  recruitmentType: z.string().trim().max(TEXT_LIMIT).optional(),
  targets: z.array(z.string().trim().min(1).max(TEXT_LIMIT)).max(20).optional(),
  target: z.string().trim().max(TEXT_LIMIT).optional(),
  updatedAt: z.string().trim().max(40).optional(),
  deadline: z.string().trim().max(TEXT_LIMIT).optional(),
  applyUrl: z.string().trim().max(4000).optional(),
  noticeUrl: z.string().trim().max(4000).optional(),
  exams: z.array(z.string().trim().min(1).max(TEXT_LIMIT)).max(20).optional(),
  notes: z.string().trim().max(TEXT_LIMIT).optional(),
});

export const campusIngestRequestSchema = z.object({
  source: z.string().trim().min(1).max(40).regex(/^[a-z0-9-]+$/i, "source 只能用字母、数字和短横线。").optional().default("muse"),
  records: z.array(ingestItemSchema).min(1).max(INGEST_MAX_RECORDS),
});

export type CampusIngestRequest = z.infer<typeof campusIngestRequestSchema>;

export function campusIngestToken() {
  return process.env.CAMPUS_INGEST_TOKEN?.trim() ?? "";
}

export function campusIngestAuthorized(header: string | null) {
  const expected = campusIngestToken();
  if (!expected || expected.length < 16) return false;
  const value = header?.trim() ?? "";
  const token = value.toLowerCase().startsWith("bearer ") ? value.slice(7).trim() : value;
  if (!token) return false;
  const left = Buffer.from(token);
  const right = Buffer.from(expected);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function clip(value: string) {
  return value.length > TEXT_LIMIT ? value.slice(0, TEXT_LIMIT) : value;
}

export function normalizeIngestRecords(input: CampusIngestRequest, today = chinaDate()): CampusRecord[] {
  const source = input.source.toLowerCase();
  const records: CampusRecord[] = [];
  for (const item of input.records) {
    const recruitmentTypes = item.recruitmentTypes?.length ? item.recruitmentTypes.map(clip) : splitList(item.recruitmentType ?? "");
    const targets = item.targets?.length ? item.targets.map(clip) : parseTargets(item.target ?? "");
    const deadlineRaw = clip(item.deadline ?? "");
    const applyUrl = parseHttpUrl(item.applyUrl ?? "");
    const noticeUrl = parseHttpUrl(item.noticeUrl ?? "");
    const draft: CampusRecord = {
      id: "",
      company: clip(item.company.replace(/\s+/g, " ")),
      companyType: clip(item.companyType),
      industry: clip(item.industry),
      recruitmentTypes,
      targets,
      location: clip(item.location.replace(/\s+/g, " ")),
      positions: clip(item.positions.replace(/\s+/g, " ")),
      updatedAt: parsePotatoDate(item.updatedAt ?? "") ?? today,
      deadlineRaw,
      deadlineDate: parsePotatoDate(deadlineRaw),
      applyUrl,
      noticeUrl,
      exams: (item.exams ?? []).map(clip).slice(0, 20),
      reviewNote: clip(item.notes ? `来源：${source}；${item.notes}` : `来源：${source}`),
      sourceRows: source,
    };
    records.push({ ...draft, id: campusSourceRecordId(source, draft) });
  }
  return keepFreshCampusRecords(records, today);
}

export async function ingestCampusRecords(input: CampusIngestRequest, today = chinaDate()) {
  const incoming = normalizeIngestRecords(input, today);
  const current = await readCampusDataset().catch(() => null);
  const before = current?.records.length ?? 0;
  const identities = new Set((current?.records ?? []).map(campusIdentityKey));
  const merged = mergeCampusRecords([current?.records ?? [], incoming], today);
  const dataset = parseCampusDataset(JSON.stringify(buildCampusDataset(merged, today)));
  await writeCampusDataset(dataset);
  const added = incoming.filter((record) => !identities.has(campusIdentityKey(record))).length;
  return {
    accepted: incoming.length,
    added,
    merged: incoming.length - added,
    droppedExpired: input.records.length - incoming.length,
    total: dataset.records.length,
    previousTotal: before,
    preparedAt: dataset.preparedAt,
    source: input.source.toLowerCase(),
  };
}
