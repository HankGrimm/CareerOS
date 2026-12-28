import { createHash } from "node:crypto";
import { chinaDate, keepFreshCampusRecords, type CampusRecord } from "../campus";
import { campusIdentityKey, preferCampusRecord } from "./identity";

export const POTATO_SOURCE_NAME = "土豆🥔28.27.26.25届岗位投递表②";
export const POTATO_SOURCE_URL = "https://docs.qq.com/sheet/DRG12ZmNtSkJQbVdS?tab=BB08J2";
export const POTATO_FILE_ID = "DRG12ZmNtSkJQbVdS";
export const POTATO_SHEET_ID = "BB08J2";
export const POTATO_HEADER = [
  "更新时间",
  "企业性质",
  "公司名称",
  "行业大类",
  "批次",
  "招聘岗位",
  "官方公告",
  "投递方式",
  "截止时间",
  "工作地点",
  "招聘对象",
  "内推码/备注",
] as const;

const TEXT_LIMIT = 6000;
const LIST_LIMIT = 20;

export type PotatoRow = {
  rowIndex: number;
  cells: string[];
};

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (inQuotes) {
      if (char === "\"") {
        if (text[i + 1] === "\"") {
          field += "\"";
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === "\"") {
      inQuotes = true;
      continue;
    }
    if (char === ",") {
      row.push(field);
      field = "";
      continue;
    }
    if (char === "\n") {
      if (field.endsWith("\r")) field = field.slice(0, -1);
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      continue;
    }
    field += char;
  }
  if (field.length || row.length) {
    if (field.endsWith("\r")) field = field.slice(0, -1);
    row.push(field);
    rows.push(row);
  }
  return rows.filter((item) => item.some((value) => value.trim()));
}

export function looksLikePotatoHeader(cells: string[]) {
  return cells[0]?.replace(/\s+/g, "") === "更新时间" && cells[2]?.includes("公司");
}

export function parsePotatoDate(value: string): string | null {
  const trimmed = value.trim().replace(/[.]/g, "/");
  const match = trimmed.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  if (!match) return null;
  const iso = `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
  if (Number.isNaN(Date.parse(`${iso}T00:00:00Z`))) return null;
  const [, month, day] = iso.split("-").map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const probe = new Date(`${iso}T00:00:00Z`);
  if (probe.getUTCMonth() + 1 !== month || probe.getUTCDate() !== day) return null;
  return iso;
}

export function splitList(value: string) {
  return [...new Set(value.split(/[,，;；、/|]+/).map((item) => clip(item.trim())).filter(Boolean))].slice(0, LIST_LIMIT);
}

export function parseTargets(value: string) {
  const trimmed = clip(value.trim());
  if (!trimmed) return [];
  const fromYears = [...trimmed.matchAll(/20\d{2}/g)].map((match) => `${match[0]}届`);
  const unique = [...new Set(fromYears)];
  if (unique.length) return unique.slice(0, LIST_LIMIT);
  return splitList(trimmed);
}

export function parseHttpUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString().slice(0, 4000);
  } catch {
    return null;
  }
}

export function potatoRecordId(input: Pick<CampusRecord, "company" | "recruitmentTypes" | "positions" | "location">) {
  const hash = createHash("sha1")
    .update(["potato", input.company, input.recruitmentTypes.join("|"), input.positions, input.location].join("\n"))
    .digest("hex")
    .slice(0, 16);
  return `td-${hash}`;
}

export function rowToCampusRecord(row: PotatoRow): CampusRecord | null {
  const cells = [...row.cells];
  while (cells.length < POTATO_HEADER.length) cells.push("");
  const company = clip(cells[2].replace(/\s+/g, " ").trim());
  if (!company) return null;
  if (looksLikePotatoHeader(cells)) return null;
  const updatedAt = parsePotatoDate(cells[0]);
  const deadlineRaw = clip(cells[8].trim());
  const deadlineDate = parsePotatoDate(deadlineRaw);
  const positions = clip(cells[5].replace(/\s+/g, " ").trim());
  const location = clip(cells[9].replace(/\s+/g, " ").trim());
  const recruitmentTypes = splitList(cells[4]);
  const applyUrl = parseHttpUrl(cells[7]);
  const noticeUrl = parseHttpUrl(cells[6]);
  const notes = [clip(cells[11].trim()), !parseHttpUrl(cells[6]) && cells[6].trim() ? `公告原文：${clip(cells[6].trim())}` : "", !parseHttpUrl(cells[7]) && cells[7].trim() ? `投递原文：${clip(cells[7].trim())}` : ""]
    .filter(Boolean)
    .join("；");
  const record: CampusRecord = {
    id: potatoRecordId({ company, recruitmentTypes, positions, location }),
    company,
    companyType: clip(cells[1].trim()),
    industry: clip(cells[3].trim()),
    recruitmentTypes,
    targets: parseTargets(cells[10]),
    location,
    positions,
    updatedAt,
    deadlineRaw,
    deadlineDate,
    applyUrl,
    noticeUrl,
    exams: [],
    reviewNote: notes,
    sourceRows: `potato:${row.rowIndex + 1}`,
  };
  return record;
}

export function recordsFromCsv(csv: string, startRowIndex = 0, today = chinaDate()) {
  const records: CampusRecord[] = [];
  parseCsv(csv).forEach((cells, offset) => {
    const record = rowToCampusRecord({ rowIndex: startRowIndex + offset, cells });
    if (record) records.push(record);
  });
  return keepFreshCampusRecords(records, today);
}

export function mergeCampusRecords(groups: CampusRecord[][], today = chinaDate()) {
  const byId = new Map<string, CampusRecord>();
  const byIdentity = new Map<string, string>();
  for (const group of groups) {
    for (const record of group) {
      const identity = campusIdentityKey(record);
      const existingId = byIdentity.get(identity);
      if (existingId) {
        const current = byId.get(existingId);
        if (!current) continue;
        byId.set(existingId, preferCampusRecord(record, current));
        continue;
      }
      const current = byId.get(record.id);
      if (!current) {
        byId.set(record.id, record);
        byIdentity.set(identity, record.id);
        continue;
      }
      const merged = preferCampusRecord(record, current);
      byId.set(current.id, merged);
      byIdentity.set(identity, current.id);
    }
  }
  return keepFreshCampusRecords([...byId.values()], today).sort((left, right) => {
    const byDate = (right.updatedAt ?? "").localeCompare(left.updatedAt ?? "");
    return byDate || left.company.localeCompare(right.company, "zh-CN") || left.id.localeCompare(right.id);
  });
}

export function buildCampusDataset(records: CampusRecord[], preparedAt = chinaDate()) {
  return {
    schemaVersion: 1 as const,
    sourceName: POTATO_SOURCE_NAME,
    sourceUrl: POTATO_SOURCE_URL,
    preparedAt,
    records: keepFreshCampusRecords(records, preparedAt),
  };
}

function clip(value: string) {
  return value.length > TEXT_LIMIT ? value.slice(0, TEXT_LIMIT) : value;
}
