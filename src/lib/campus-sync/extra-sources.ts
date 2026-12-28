import { createHash } from "node:crypto";
import { chinaDate, keepFreshCampusRecords, type CampusRecord } from "../campus";
import { parseHttpUrl, parsePotatoDate } from "./parse-potato";
import { campusIdentityKey } from "./identity";

const TEXT_LIMIT = 6000;
const FETCH_TIMEOUT_MS = 20_000;
const MAX_BYTES = 8 * 1024 * 1024;

export type ExtraCampusSource = {
  id: string;
  name: string;
  url: string;
  parse: (json: unknown) => CampusRecord[];
};

const CITY_MAP: Record<string, string> = {
  "Hong Kong": "香港",
  Shanghai: "上海",
  Beijing: "北京",
  Shenzhen: "深圳",
  Guangzhou: "广州",
  Hangzhou: "杭州",
  Singapore: "新加坡",
  Sydney: "悉尼",
};

function clip(value: string) {
  return value.length > TEXT_LIMIT ? value.slice(0, TEXT_LIMIT) : value;
}

function text(value: unknown) {
  return clip(typeof value === "string" ? value.trim() : "");
}

function list(value: unknown) {
  const items = Array.isArray(value) ? value : [value];
  return [...new Set(items.map(text).filter(Boolean))].slice(0, 20);
}

function extraRecordId(sourceId: string, record: Pick<CampusRecord, "company" | "recruitmentTypes" | "positions" | "location" | "targets" | "applyUrl" | "noticeUrl">) {
  const hash = createHash("sha1").update(`${sourceId}\n${campusIdentityKey(record)}`).digest("hex").slice(0, 16);
  return `${sourceId.slice(0, 8)}-${hash}`;
}

export function parseHuEunList(rows: unknown, today = chinaDate()): CampusRecord[] {
  if (!Array.isArray(rows)) throw new Error("HU-eun 校招汇总格式无效。");
  const records: CampusRecord[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const item = row as Record<string, unknown>;
    const company = text(item["公司名称"]);
    const positions = text(item["招聘岗位"]);
    const updatedAt = parsePotatoDate(text(item["更新时间"]));
    const applyUrl = parseHttpUrl(text(item["投递方式"]));
    const noticeUrl = parseHttpUrl(text(item["官方公告"]));
    if (!company || !positions || !updatedAt || !(applyUrl || noticeUrl)) continue;
    const deadlineRaw = text(item["截止时间"]);
    const location = list(item["工作地点"]).join("，") || text(item["工作地点文本"]);
    const recruitmentTypes = list(item["批次"]);
    const targets = list(item["招聘对象"]);
    const draft: CampusRecord = {
      id: "",
      company,
      companyType: list(item["企业性质"]).join(" / "),
      industry: list(item["行业大类"]).join(" / "),
      recruitmentTypes,
      targets,
      location,
      positions,
      updatedAt,
      deadlineRaw,
      deadlineDate: parsePotatoDate(deadlineRaw),
      applyUrl,
      noticeUrl,
      exams: list(item["是否需要笔试"]),
      reviewNote: "来源：HU-eun 校招汇总",
      sourceRows: "hu-eun",
    };
    records.push({ ...draft, id: extraRecordId("hu-eun", draft) });
  }
  return keepFreshCampusRecords(records, today);
}

export function parseGreenhouseBoard(payload: unknown, slug: string, company: string, today = chinaDate()): CampusRecord[] {
  const jobs = payload && typeof payload === "object" && "jobs" in payload
    ? (payload as { jobs: unknown }).jobs
    : null;
  if (!Array.isArray(jobs)) throw new Error(`${company} Greenhouse 职位格式无效。`);
  const records: CampusRecord[] = [];
  for (const row of jobs) {
    if (!row || typeof row !== "object") continue;
    const job = row as {
      id?: number;
      title?: string;
      location?: { name?: string };
      absolute_url?: string;
      updated_at?: string;
      application_deadline?: string;
    };
    const title = text(job.title);
    const place = text(job.location?.name);
    if (!title || !place || !Number.isSafeInteger(job.id)) continue;
    const intern = /\bintern(ship)?\b|实习/i.test(title);
    if (!intern && !/\b(new grad(uate)?|graduate (opportunity|program|role|engineer|trader))\b|校招|应届/i.test(title)) continue;
    if (!/Hong Kong|Shanghai|Beijing|Shenzhen|Guangzhou|Hangzhou|China|香港|上海|北京|深圳|广州|杭州/i.test(place)) continue;
    const applyUrl = parseHttpUrl(text(job.absolute_url));
    if (!applyUrl) continue;
    const location = place.replace(/Hong Kong|Shanghai|Beijing|Shenzhen|Guangzhou|Hangzhou|Singapore|Sydney/gi, (name) => CITY_MAP[name] ?? name);
    const published = Date.parse(text(job.updated_at));
    const deadlineRaw = text(job.application_deadline);
    const draft: CampusRecord = {
      id: `gh-${slug}-${job.id}`,
      company,
      companyType: "外企",
      industry: "金融",
      recruitmentTypes: [intern ? "实习" : "校招"],
      targets: [],
      positions: title,
      location,
      updatedAt: Number.isFinite(published) ? chinaDate(new Date(published)) : today,
      deadlineRaw,
      deadlineDate: parsePotatoDate(deadlineRaw),
      applyUrl,
      noticeUrl: null,
      exams: [],
      reviewNote: `来源：${company} Greenhouse`,
      sourceRows: `greenhouse:${slug}:${job.id}`,
    };
    records.push(draft);
  }
  return keepFreshCampusRecords(records, today);
}

export const EXTRA_CAMPUS_SOURCES: ExtraCampusSource[] = [
  {
    id: "hu-eun",
    name: "HU-eun 校招汇总",
    url: "https://raw.githubusercontent.com/HU-eun/campus-recruitment/main/data/jobs.json",
    parse: (json) => parseHuEunList(json),
  },
  {
    id: "jumptrading",
    name: "Jump Trading",
    url: "https://boards-api.greenhouse.io/v1/boards/jumptrading/jobs",
    parse: (json) => parseGreenhouseBoard(json, "jumptrading", "Jump Trading"),
  },
  {
    id: "towerresearchcapital",
    name: "Tower Research Capital",
    url: "https://boards-api.greenhouse.io/v1/boards/towerresearchcapital/jobs",
    parse: (json) => parseGreenhouseBoard(json, "towerresearchcapital", "Tower Research Capital"),
  },
];

export type ExtraSourceReport = {
  id: string;
  name: string;
  ok: boolean;
  count: number;
  message?: string;
};

async function readJson(url: string) {
  const response = await fetch(url, {
    cache: "no-store",
    redirect: "follow",
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const length = Number(response.headers.get("content-length") ?? "0");
  if (length > MAX_BYTES) throw new Error("来源体积过大。");
  const raw = Buffer.from(await response.arrayBuffer());
  if (raw.byteLength > MAX_BYTES) throw new Error("来源体积过大。");
  return JSON.parse(raw.toString("utf8")) as unknown;
}

export function extraSourcesEnabled() {
  return process.env.CAMPUS_EXTRA_SOURCES_DISABLED !== "1";
}

export async function fetchExtraCampusSources(sources = EXTRA_CAMPUS_SOURCES): Promise<{
  records: CampusRecord[];
  reports: ExtraSourceReport[];
}> {
  if (!extraSourcesEnabled()) {
    return { records: [], reports: sources.map((source) => ({ id: source.id, name: source.name, ok: false, count: 0, message: "附加源已关闭。" })) };
  }
  const reports: ExtraSourceReport[] = [];
  const groups: CampusRecord[][] = [];
  for (const source of sources) {
    try {
      const json = await readJson(source.url);
      const records = source.parse(json);
      groups.push(records);
      reports.push({ id: source.id, name: source.name, ok: true, count: records.length });
    } catch (error) {
      reports.push({
        id: source.id,
        name: source.name,
        ok: false,
        count: 0,
        message: error instanceof Error ? error.message : "读取失败",
      });
    }
  }
  return { records: groups.flat(), reports };
}
