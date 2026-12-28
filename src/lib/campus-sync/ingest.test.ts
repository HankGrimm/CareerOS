import { afterEach, describe, expect, it } from "vitest";
import { campusIngestAuthorized, campusIngestRequestSchema, normalizeIngestRecords } from "./ingest";

describe("campus ingest", () => {
  afterEach(() => {
    delete process.env.CAMPUS_INGEST_TOKEN;
  });

  it("accepts Muse-shaped records and stamps a source id", () => {
    const parsed = campusIngestRequestSchema.parse({
      source: "muse",
      records: [{
        company: "示例科技",
        positions: "后端实习生",
        location: "深圳",
        recruitmentTypes: ["实习"],
        targets: ["2027届"],
        deadline: "招满为止",
        noticeUrl: "https://mp.weixin.qq.com/s/abc123",
        applyUrl: "https://example.com/apply",
      }],
    });
    const records = normalizeIngestRecords(parsed, "2026-12-28");
    expect(records).toHaveLength(1);
    expect(records[0].id.startsWith("muse-")).toBe(true);
    expect(records[0].reviewNote).toContain("muse");
    expect(records[0].updatedAt).toBe("2026-12-28");
  });

  it("rejects a short ingest token and accepts a matching bearer header", () => {
    process.env.CAMPUS_INGEST_TOKEN = "short";
    expect(campusIngestAuthorized("Bearer short")).toBe(false);
    process.env.CAMPUS_INGEST_TOKEN = "campus-ingest-token-ok";
    expect(campusIngestAuthorized("Bearer campus-ingest-token-ok")).toBe(true);
    expect(campusIngestAuthorized("Bearer other-ingest-token-ok")).toBe(false);
  });
});
