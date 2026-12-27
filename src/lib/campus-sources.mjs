import { createHash } from "node:crypto";
import { z } from "zod";
import { campusDatasetSchema } from "./campus-dataset.mjs";

const day = z.iso.date();
const chinaCalendar = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
});
export const chinaDay = (date) => chinaCalendar.format(date);
const text = (s) => typeof s === "string" ? s.trim().slice(0, 6000) : "";
const list = (v) => [...new Set((Array.isArray(v) ? v : [v]).map(text).filter(Boolean))].slice(0, 20);
const normalized = (s) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

function date(value) {
  const m = text(value).match(/^(\d{4})[-./年](\d{1,2})[-./月](\d{1,2})日?$/);
  if (!m) return null;
  const iso = [m[1], m[2].padStart(2, "0"), m[3].padStart(2, "0")].join("-");
  return day.safeParse(iso).success ? iso : null;
}

function link(value) {
  const url = text(value);
  if (url.length > 4000 || !/^https?:\/\/\S+$/i.test(url)) return null;
  try {
    const parsed = new URL(url);
    return parsed.username || parsed.password ? null : parsed.href;
  } catch { return null; }
}

const keyOf = (r) => {
  // Generic career pages are frequently shared by different jobs and recruitment rounds.
  const detail = r.noticeUrl?.startsWith("https://mp.weixin.qq.com/s/")
    ? r.noticeUrl.split("?")[0]
    : [normalized(r.positions), normalized(r.location), [...r.targets].sort().join(",")];
  return JSON.stringify([normalized(r.company), [...r.recruitmentTypes].sort(), detail]);
};

export function mergeRecords(groups, baseline = []) {
  // Keep every published ID addressable by previously saved Agent and detail links.
  const map = new Map();
  const merged = [...baseline];
  baseline.forEach((row, index) => map.set(keyOf(row), index));
  for (const records of groups) {
    for (const r of records) {
      const key = keyOf(r);
      const index = map.get(key);
      if (index === undefined) {
        map.set(key, merged.push(r) - 1);
      } else {
        const old = merged[index];
        if ((r.updatedAt ?? "") > (old.updatedAt ?? "")) {
          merged[index] = { ...r, id: old.id, applyUrl: r.applyUrl ?? old.applyUrl, noticeUrl: r.noticeUrl ?? old.noticeUrl };
        }
      }
    }
  }
  return merged;
}

export function parseCampusList(rows) {
  if (!Array.isArray(rows)) throw new Error("Invalid campus feed");
  const records = [];
  for (const row of rows) {
    const company = text(row?.["公司名称"]);
    const positions = text(row?.["招聘岗位"]);
    const updatedAt = date(row?.["更新时间"]);
    const applyUrl = link(row?.["投递方式"]);
    const noticeUrl = link(row?.["官方公告"]);
    if (!company || !positions || !updatedAt || !(applyUrl || noticeUrl)) continue;
    const deadlineRaw = text(row["截止时间"]);
    const record = {
      company, positions, updatedAt, applyUrl, noticeUrl,
      companyType: list(row["企业性质"]).join(" / "), industry: list(row["行业大类"]).join(" / "),
      recruitmentTypes: list(row["批次"]), targets: list(row["招聘对象"]),
      location: list(row["工作地点"]).join(",") || text(row["工作地点文本"]),
      deadlineRaw, deadlineDate: date(deadlineRaw), exams: list(row["是否需要笔试"]),
      reviewNote: "", sourceRows: "",
    };
    const id = "hu-" + createHash("sha256").update(keyOf(record)).digest("hex").slice(0, 24);
    records.push({ ...record, id });
  }
  if (!records.length) throw new Error("No usable campus rows");
  return mergeRecords([records]);
}

const places = new Map([
  ["Hong Kong", "香港"], ["Shanghai", "上海"], ["Beijing", "北京"], ["Shenzhen", "深圳"],
  ["Guangzhou", "广州"], ["Hangzhou", "杭州"], ["Singapore", "新加坡"], ["Sydney", "悉尼"],
]);

export function parseBoard(payload, slug, company) {
  if (!Array.isArray(payload?.jobs) || !payload.jobs.length) throw new Error("Invalid employer feed");
  const jobs = [];
  for (const row of payload.jobs) {
    const title = text(row?.title);
    const place = text(row?.location?.name);
    if (!title || !Number.isSafeInteger(row.id) || !row.location) throw new Error("Invalid employer row");
    const intern = /\bintern(ship)?\b|实习/i.test(title);
    if (!intern && !/\b(new grad(uate)?|graduate (opportunity|program|role|engineer|trader))\b|校招|应届/i.test(title)) continue;
    if (!/Hong Kong|Shanghai|Beijing|Shenzhen|Guangzhou|Hangzhou|China|香港|上海|北京|深圳|广州|杭州/i.test(place)) continue;
    const applyUrl = link(row.absolute_url);
    if (!applyUrl) throw new Error("Missing employer link");
    const location = place.replace(/Hong Kong|Shanghai|Beijing|Shenzhen|Guangzhou|Hangzhou|Singapore|Sydney/gi,
      (name) => places.get(name) ?? name);
    const published = Date.parse(row.updated_at);
    const deadlineRaw = text(row.application_deadline);
    jobs.push({
      id: "gh-" + slug + "-" + row.id, company, companyType: "", industry: "金融",
      recruitmentTypes: [intern ? "实习" : "校招"], targets: [], positions: title, location,
      updatedAt: Number.isFinite(published) ? chinaDay(new Date(published)) : null,
      deadlineRaw, deadlineDate: date(deadlineRaw), applyUrl, noticeUrl: null,
      exams: [], reviewNote: "", sourceRows: "",
    });
  }
  return jobs;
}

export const sources = [
  {
    id: "lujie", name: "录阶 · Lujie-Careerkit", type: "snapshot",
    url: "https://raw.githubusercontent.com/Chozzc/Lujie-Careerkit/main/data/campus/current.json",
    parse: (json) => campusDatasetSchema.parse(json),
  },
  {
    id: "campus", name: "HU-eun · 校招汇总", type: "list",
    url: "https://raw.githubusercontent.com/HU-eun/campus-recruitment/main/data/jobs.json",
    parse: (json) => ({ records: parseCampusList(json) }),
  },
  ...[["jumptrading", "Jump Trading"], ["towerresearchcapital", "Tower Research Capital"]].map(([slug, name]) => ({
    id: slug, name, type: "employer",
    url: "https://boards-api.greenhouse.io/v1/boards/" + slug + "/jobs",
    parse: (json) => ({ records: parseBoard(json, slug, name) }),
  })),
];
