import { chinaDate } from "../campus";
import { parseCampusDataset } from "../campus-dataset.mjs";
import { readCampusDataset, writeCampusDataset, writeCampusSyncStatus, type CampusSyncStatus } from "../campus-store";
import { EXTRA_CAMPUS_SOURCES, extraSourcesEnabled, fetchExtraCampusSources } from "./extra-sources";
import { buildCampusDataset, mergeCampusRecords, recordsFromCsv } from "./parse-potato";
import { fetchPotatoSheetCsv } from "./tencent-docs";

const MIN_RECORDS = 200;

export async function syncCampusCatalog(options: { token?: string } = {}): Promise<CampusSyncStatus> {
  const startedAt = new Date().toISOString();
  const today = chinaDate();
  try {
    const { csv, totalRows } = await fetchPotatoSheetCsv({ token: options.token });
    const incoming = recordsFromCsv(csv, 0, today);
    if (incoming.length < MIN_RECORDS) {
      throw new Error(`土豆表有效记录过少（${incoming.length}），已保留现有校招库。`);
    }
    const extras = extraSourcesEnabled()
      ? await fetchExtraCampusSources()
      : { records: [], reports: EXTRA_CAMPUS_SOURCES.map((source) => ({ id: source.id, name: source.name, ok: false, count: 0, message: "附加源已关闭。" })) };
    const current = await readCampusDataset().catch(() => null);
    const merged = mergeCampusRecords([current?.records ?? [], incoming, extras.records], today);
    const dataset = parseCampusDataset(JSON.stringify(buildCampusDataset(merged, chinaDate())));
    await writeCampusDataset(dataset);
    const extrasOk = extras.reports.filter((item) => item.ok).length;
    const extrasFailed = extras.reports.filter((item) => !item.ok).length;
    const extrasImported = extras.records.length;
    const status: CampusSyncStatus = {
      state: "ok",
      source: "pool",
      startedAt,
      finishedAt: new Date().toISOString(),
      sheetRows: totalRows,
      imported: incoming.length,
      extrasImported,
      extrasFailed,
      total: dataset.records.length,
      preparedAt: dataset.preparedAt,
      sources: [
        { id: "potato", name: "土豆投递表", ok: true, count: incoming.length },
        ...extras.reports,
      ],
      message: extrasFailed
        ? `已同步土豆 ${incoming.length} 条，附加源成功 ${extrasOk}/${extras.reports.length}，去重后目录 ${dataset.records.length} 条。`
        : `已同步土豆 ${incoming.length} 条、附加源 ${extrasImported} 条，去重后目录 ${dataset.records.length} 条。`,
    };
    await writeCampusSyncStatus(status);
    return status;
  } catch (error) {
    const status: CampusSyncStatus = {
      state: "error",
      source: "pool",
      startedAt,
      finishedAt: new Date().toISOString(),
      message: error instanceof Error ? error.message : "校招库同步失败。",
    };
    await writeCampusSyncStatus(status);
    throw Object.assign(error instanceof Error ? error : new Error(status.message), { status });
  }
}

export const DISABLED_SOURCES = [
  {
    id: "givemeoc",
    name: "来个OC / givemeoc.com",
    reason: "站点声明禁止人工采集和爬虫，投递链接需登录后可见。未接入。",
  },
  {
    id: "boss",
    name: "BOSS直聘",
    reason: "官方开放平台面向企业 IM/审批，没有公开校招职位搜索 API。未接入网页抓取。",
  },
] as const;
