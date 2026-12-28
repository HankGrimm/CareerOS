import { USER_ADDED_QUOTE, type DraftConflict, type DraftItem } from "./draft-schema";
import { careerFactIdentity, detectCareerConflicts, type ExistingFactIdentity } from "./fact-identity";
import {
  careerFactDataSchema,
  getPointerValue,
  reviewableFieldPointers,
  type CareerFactData,
  type CareerFactKind,
} from "./fact-schema";
import { analyzeMissingFields, buildFollowUpQuestions } from "./missing-fields";

export const DUMP_START = "<<<CAREEROS_DUMP>>>";
export const DUMP_END = "<<<END_DUMP>>>";

export const COLLECTOR_CHAT_DESTINATIONS = [
  { id: "chatgpt", label: "ChatGPT", url: "https://chatgpt.com/" },
  { id: "grok", label: "Grok", url: "https://grok.com/" },
  { id: "gemini", label: "Gemini", url: "https://gemini.google.com/app" },
  { id: "doubao", label: "豆包", url: "https://www.doubao.com/chat/" },
] as const;

export const COLLECTOR_PROMPT = `你是职业经历采访员，帮助候选人把亲身经历说清楚，方便写进职业画像。

可以用语音聊。一次只问一块，先从最近一段实习或工作开始，再问教育、项目、比赛获奖、技能。候选人说「下一段」或「整理输出」时，再进入下一块或收尾。

硬规则：
- 只记录候选人亲口说的事实。没有说的数字、职务、结果、证书不要补。
- 「参与」不要改成「主导」，「协助」不要改成「独立负责」。
- 缺开始/结束时间、公司、岗位、学校、专业时要追问；对方说不清楚就留空，写「未提供」。
- 不要评价好不好、不要给简历润色、不要输出 JSON。

聊完或对方说「整理输出」时，只输出下面这份清单（不要加前后解释）。每一段经历用【经历】开头：

${DUMP_START}
【经历】
类型：实习经历
公司：
职位：
开始时间：
结束时间：
职责/成果：
- 
原文原话：
【经历】
类型：教育经历
学校：
学历：
专业：
开始时间：
结束时间：
原文原话：
${DUMP_END}

类型只能是：教育经历、工作经历、实习经历、项目经历、比赛、获奖/证书、技能、课程/培训、志愿/社团、其他。
开始/结束时间尽量写成 YYYY-MM，还在进行写「至今」。没有的字段留空。原文原话必须是候选人自己的句子。`;

const KIND_RULES: Array<{ pattern: RegExp; kind: CareerFactKind }> = [
  { pattern: /实习|internship/i, kind: "INTERNSHIP" },
  { pattern: /教育|学校|学历|education/i, kind: "EDUCATION" },
  { pattern: /项目|project/i, kind: "PROJECT" },
  { pattern: /比赛|竞赛|competition/i, kind: "COMPETITION" },
  { pattern: /奖|证书|award|certificate/i, kind: "AWARD" },
  { pattern: /技能|skill/i, kind: "SKILL" },
  { pattern: /课程|培训|course/i, kind: "COURSE" },
  { pattern: /志愿|社团|volunteer/i, kind: "VOLUNTEER" },
  { pattern: /其他|other/i, kind: "OTHER" },
  { pattern: /工作|全职|work/i, kind: "WORK" },
];

const HIGHLIGHT_LABELS = /^(职责|成果|亮点|职责\/成果|工作成果|实习成果|项目成果|经历亮点|收获|补充说明|highlights)$/i;
const QUOTE_LABELS = /^(原文原话|原话|quote)$/i;
const KIND_LABELS = /^(类型|kind|type)$/i;
const TECH_LABELS = /^(技术|tech)$/i;

const FIELD_ALIASES: Record<CareerFactKind, Record<string, string>> = {
  EDUCATION: { 学校: "school", 学历: "degree", 专业: "major", gpa: "gpa", GPA: "gpa", 开始时间: "start", 结束时间: "end", school: "school", degree: "degree", major: "major", start: "start", end: "end" },
  WORK: { 公司: "company", 职位: "role", 岗位: "role", 角色: "role", 开始时间: "start", 结束时间: "end", 团队: "team", 地点: "location", company: "company", role: "role", start: "start", end: "end" },
  INTERNSHIP: { 公司: "company", 职位: "role", 岗位: "role", 角色: "role", 开始时间: "start", 结束时间: "end", 团队: "team", 地点: "location", company: "company", role: "role", start: "start", end: "end" },
  PROJECT: { 项目名称: "name", 名称: "name", 担任角色: "role", 角色: "role", 链接: "link", 开始时间: "start", 结束时间: "end", name: "name", role: "role", link: "link", start: "start", end: "end" },
  COMPETITION: { 比赛名称: "name", 名称: "name", 主办方: "organizer", 级别: "level", 时间: "date", 获奖结果: "result", 结果: "result", name: "name", organizer: "organizer", date: "date" },
  AWARD: { 奖项名称: "name", 名称: "name", 颁发机构: "issuer", 获得时间: "date", 时间: "date", name: "name", issuer: "issuer", date: "date" },
  SKILL: { 技能名称: "name", 名称: "name", 掌握程度: "level", 使用年限: "years", name: "name", level: "level", years: "years" },
  COURSE: { 课程名称: "name", 名称: "name", 机构: "organizer", 时间: "date", name: "name", organizer: "organizer", date: "date" },
  VOLUNTEER: { 组织: "organization", 角色: "role", 开始时间: "start", 结束时间: "end", organization: "organization", role: "role", start: "start", end: "end" },
  OTHER: { 标题: "title", 名称: "title", 备注: "note", title: "title", note: "note" },
};

const MAX_DUMP_ITEMS = 20;

export function extractDumpBody(text: string): string | null {
  const source = text.replace(/\r\n/g, "\n");
  const start = source.indexOf(DUMP_START);
  const end = source.indexOf(DUMP_END);
  if (start >= 0) {
    const from = start + DUMP_START.length;
    return (end > from ? source.slice(from, end) : source.slice(from)).trim() || null;
  }
  if (/【经历】/.test(source) && /类型\s*[：:]/.test(source)) return source.trim();
  return null;
}

function normalizeLabel(label: string) {
  return label.normalize("NFKC").replace(/\s+/g, "").trim();
}

function normalizeDate(value: string) {
  const trimmed = value.replace(/未提供|不知道|不记得/g, "").trim();
  if (!trimmed) return "";
  if (/至今|现在|目前|present/i.test(trimmed)) return "至今";
  const yearMonth = trimmed.match(/(\d{4})\s*年\s*(\d{1,2})\s*月/);
  if (yearMonth) return `${yearMonth[1]}-${yearMonth[2].padStart(2, "0")}`;
  const iso = trimmed.match(/(\d{4})[./-](\d{1,2})(?:[./-](\d{1,2}))?/);
  if (iso) return iso[3] ? `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}` : `${iso[1]}-${iso[2].padStart(2, "0")}`;
  return trimmed;
}

function parseBlockMap(block: string): Record<string, string> {
  const lines = block.replace(/\r\n/g, "\n").split("\n");
  const collected: Record<string, string[]> = {};
  let currentKey = "";
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^(.{1,16}?)[：:]\s*(.*)$/);
    const key = match ? normalizeLabel(match[1]) : "";
    if (match && key && !/^https?$/i.test(key) && !/^https?:\/\//i.test(line)) {
      currentKey = key;
      collected[currentKey] = collected[currentKey] ?? [];
      if (match[2].trim()) collected[currentKey].push(match[2].trim());
      continue;
    }
    if (!currentKey) continue;
    collected[currentKey].push(line.replace(/^[-*•·、]\s*/, "").trim());
  }
  return Object.fromEntries(Object.entries(collected).map(([key, values]) => [key, values.filter(Boolean).join("\n")]));
}

function resolveKind(value: string): CareerFactKind | null {
  const text = value.trim();
  for (const rule of KIND_RULES) {
    if (rule.pattern.test(text)) return rule.kind;
  }
  return null;
}

function scalar(value: string | undefined) {
  if (!value) return "";
  return value.split("\n")[0].replace(/^[-*•·、]\s*/, "").trim();
}

function bullets(value: string | undefined) {
  if (!value) return [];
  return value.split("\n").map((line) => line.replace(/^[-*•·、]\s*/, "").trim()).filter((line) => line && line !== "未提供");
}

function buildData(kind: CareerFactKind, fields: Record<string, string>, highlights: string[]): CareerFactData | null {
  const aliases = FIELD_ALIASES[kind];
  const mapped: Record<string, unknown> = { kind, highlights };
  for (const [label, value] of Object.entries(fields)) {
    const key = aliases[label];
    if (!key) continue;
    const next = key === "start" || key === "end" || key === "date" ? normalizeDate(scalar(value)) : scalar(value);
    if (next && next !== "未提供") mapped[key] = next;
  }
  if (kind === "PROJECT") {
    const tech = fields["技术"] || fields.tech;
    if (tech) mapped.tech = bullets(tech).flatMap((line) => line.split(/[、,，]/)).map((item) => item.trim()).filter(Boolean);
  }
  const requiredDefaults: Record<string, string> = {
    EDUCATION: "school,degree,major,start,end",
    WORK: "company,role,start,end",
    INTERNSHIP: "company,role,start,end",
    PROJECT: "name,role",
    COMPETITION: "name",
    AWARD: "name",
    SKILL: "name",
    COURSE: "name",
    VOLUNTEER: "organization,role",
    OTHER: "title",
  };
  for (const key of requiredDefaults[kind].split(",")) {
    if (typeof mapped[key] !== "string") mapped[key] = "";
  }
  const parsed = careerFactDataSchema.safeParse(mapped);
  return parsed.success ? parsed.data : null;
}

function toDraftItem(kind: CareerFactKind, data: CareerFactData, quote: string, tempId: string): DraftItem {
  const provenance = quote.trim() || USER_ADDED_QUOTE;
  const fields = reviewableFieldPointers(data as unknown as Record<string, unknown>).map((path) => ({
    path,
    value: getPointerValue(data as unknown as Record<string, unknown>, path),
    status: "pending" as const,
    quote: provenance,
    conflictWith: [],
  }));
  return {
    tempId,
    kind,
    data,
    fields,
    identityKey: careerFactIdentity(kind, data),
  };
}

export function parseCollectorDump(sourceText: string): DraftItem[] {
  const body = extractDumpBody(sourceText);
  if (!body) return [];
  const blocks = body.split(/【经历】/).map((block) => block.trim()).filter(Boolean);
  const items: DraftItem[] = [];
  for (const block of blocks) {
    if (items.length >= MAX_DUMP_ITEMS) break;
    const map = parseBlockMap(block);
    const kindLabel = Object.entries(map).find(([label]) => KIND_LABELS.test(label))?.[1] ?? "";
    const kind = resolveKind(kindLabel);
    if (!kind) continue;
    const highlights = Object.entries(map)
      .filter(([label]) => HIGHLIGHT_LABELS.test(label))
      .flatMap(([, value]) => bullets(value));
    const quote = Object.entries(map).find(([label]) => QUOTE_LABELS.test(label))?.[1] ?? block.slice(0, 400);
    const dataFields = Object.fromEntries(
      Object.entries(map).filter(([label]) => !HIGHLIGHT_LABELS.test(label) && !QUOTE_LABELS.test(label) && !KIND_LABELS.test(label) && !TECH_LABELS.test(label)),
    );
    if (map["技术"] || map.tech) dataFields["技术"] = map["技术"] || map.tech;
    const data = buildData(kind, dataFields, highlights);
    if (!data) continue;
    items.push(toDraftItem(kind, data, quote, `dump-${items.length + 1}`));
  }
  return items;
}

export function buildPendingDraftFromDump(input: {
  sourceText: string;
  existingFacts?: ExistingFactIdentity[];
  targetFactId?: string;
}): {
  ok: true;
  message: string;
  items: DraftItem[];
  conflicts: DraftConflict[];
  missingFields: string[];
  questions: string[];
} | null {
  if (input.targetFactId) return null;
  const items = parseCollectorDump(input.sourceText);
  if (items.length === 0) return null;
  const existing = input.existingFacts ?? [];
  const conflicts: DraftConflict[] = [];
  const finalized = items.map((item) => {
    const found = detectCareerConflicts(item.kind, item.data, existing);
    conflicts.push(...found);
    const duplicate = found.find((conflict) => conflict.type === "duplicate");
    return duplicate ? { ...item, duplicateOf: duplicate.factId } : item;
  });
  const missingFields = analyzeMissingFields(finalized);
  return {
    ok: true,
    message: "已从外部整理稿生成待确认草稿，请逐字段确认后入库。",
    items: finalized,
    conflicts,
    missingFields,
    questions: buildFollowUpQuestions(finalized, missingFields),
  };
}
