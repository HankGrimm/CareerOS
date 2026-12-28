import type { CampusRecord } from "../campus";

function normalize(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
}

function wechatNoticeKey(url: string | null) {
  if (!url?.startsWith("https://mp.weixin.qq.com/s/")) return null;
  return url.split("?")[0].toLowerCase();
}

function specificApplyKey(url: string | null) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.toLowerCase();
    const host = parsed.hostname.toLowerCase();
    const specific = host.includes("greenhouse.io")
      || /\/jobs?\/\d+/i.test(path)
      || /\/job\/[^/]+/i.test(path)
      || /\/boards\/[^/]+\/jobs\/\d+/i.test(path);
    if (!specific) return null;
    parsed.hash = "";
    parsed.search = "";
    return parsed.href.replace(/\/+$/, "").toLowerCase();
  } catch {
    return null;
  }
}

/** Cross-source fingerprint so the same posting from potato / HU-eun / Greenhouse is stored once. */
export function campusIdentityKey(record: Pick<CampusRecord, "company" | "recruitmentTypes" | "positions" | "location" | "targets" | "applyUrl" | "noticeUrl">) {
  const wechat = wechatNoticeKey(record.noticeUrl);
  if (wechat) return `wx:${wechat}`;
  const apply = specificApplyKey(record.applyUrl);
  if (apply) return `apply:${apply}`;
  return [
    "text",
    normalize(record.company),
    [...record.recruitmentTypes].map(normalize).sort().join("|"),
    normalize(record.positions),
    normalize(record.location),
    [...record.targets].map(normalize).sort().join(","),
  ].join(":");
}

export function preferCampusRecord(next: CampusRecord, current: CampusRecord): CampusRecord {
  const nextNewer = (next.updatedAt ?? "").localeCompare(current.updatedAt ?? "") > 0;
  const winner = nextNewer ? next : current;
  const other = nextNewer ? current : next;
  return {
    ...winner,
    id: current.id,
    applyUrl: winner.applyUrl ?? other.applyUrl,
    noticeUrl: winner.noticeUrl ?? other.noticeUrl,
    reviewNote: [winner.reviewNote, other.reviewNote && other.reviewNote !== winner.reviewNote ? other.reviewNote : ""]
      .filter(Boolean)
      .join("；")
      .slice(0, 6000),
    sourceRows: [current.sourceRows, next.sourceRows].filter(Boolean).join("+").slice(0, 6000),
  };
}
