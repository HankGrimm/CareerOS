import { describe, expect, it } from "vitest";
import {
  buildCampusDataset,
  mergeCampusRecords,
  parseCsv,
  parseHttpUrl,
  parsePotatoDate,
  parseTargets,
  potatoRecordId,
  recordsFromCsv,
  rowToCampusRecord,
} from "./parse-potato";

const header = "更新时间,企业性质,公司名称,行业大类,批次,招聘岗位,官方公告,投递方式,截止时间,工作地点,招聘对象,内推码/备注";
const row = "2026/12/26,民企,TCL华星-研后专场,电子/半导体,秋招补录,技术类,https://mp.weixin.qq.com/s/xzjiEElyn4wPkJAskrCKkA,https://zhaopin.tcl.com/campus/recruiting.html,招满为止,深圳广州,2027届,";

describe("potato sheet parser", () => {
  it("parses quoted CSV fields and skips the header plus notice rows", () => {
    const csv = `${header}\n注意此sheet表12月31日停止更新,,,,,,,,\n${row}\n2026/12/26,央国企,江苏银宝,\"国企\",秋招,\"住院医师,护师\",https://example.com/notice,https://example.com/apply,2027/01/04,盐城,2027届,内部推荐`;
    const records = recordsFromCsv(csv);
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({
      company: "TCL华星-研后专场",
      companyType: "民企",
      industry: "电子/半导体",
      recruitmentTypes: ["秋招补录"],
      targets: ["2027届"],
      location: "深圳广州",
      deadlineRaw: "招满为止",
      deadlineDate: null,
      updatedAt: "2026-12-26",
      applyUrl: "https://zhaopin.tcl.com/campus/recruiting.html",
      noticeUrl: "https://mp.weixin.qq.com/s/xzjiEElyn4wPkJAskrCKkA",
      sourceRows: "potato:3",
    });
    expect(records[1].positions).toContain("住院医师");
    expect(records[1].deadlineDate).toBe("2027-01-04");
    expect(records[1].id.startsWith("td-")).toBe(true);
  });

  it("keeps a stable id for the same company, batch, positions and location", () => {
    const first = rowToCampusRecord({ rowIndex: 4, cells: row.split(",") });
    const second = rowToCampusRecord({ rowIndex: 99, cells: row.split(",") });
    expect(first?.id).toBe(second?.id);
    expect(first?.id).toBe(potatoRecordId({
      company: "TCL华星-研后专场",
      recruitmentTypes: ["秋招补录"],
      positions: "技术类",
      location: "深圳广州",
    }));
  });

  it("rejects javascript URLs and impossible dates, and splits 2026,2027届", () => {
    expect(parseHttpUrl("javascript:alert(1)")).toBeNull();
    expect(parseHttpUrl("https://example.com/apply")).toBe("https://example.com/apply");
    expect(parsePotatoDate("2026-11-31")).toBeNull();
    expect(parsePotatoDate("2026/12/26")).toBe("2026-12-26");
    expect(parseTargets("2026,2027届")).toEqual(["2026届", "2027届"]);
    expect(parseCsv("a,\"b,c\"\n").flat()).toEqual(["a", "b,c"]);
  });

  it("keeps the newer duplicate and never drops a failed empty snapshot", () => {
    const older = recordsFromCsv(`${header}\n2026/12/01,民企,示例,互联网,秋招,研发,https://a.example/n,https://a.example/a,招满为止,北京,2027届,`)[0];
    const newer = recordsFromCsv(`${header}\n2026/12/26,民企,示例,互联网,秋招,研发,https://a.example/n,https://a.example/a,招满为止,北京,2027届,`)[0];
    expect(mergeCampusRecords([[older], [newer]])[0].updatedAt).toBe("2026-12-26");
    expect(buildCampusDataset([newer], "2026-12-28").sourceName).toContain("土豆");
  });

  it("drops listings whose deadline passed more than 15 days ago and keeps recent expiries", () => {
    const csv = `${header}
2026/12/01,民企,过期很久,互联网,秋招,研发,https://a.example/n,https://a.example/a,2026-12-01,北京,2027届,
2026/12/20,民企,刚过期,互联网,秋招,研发,https://a.example/n,https://a.example/a,2026-12-20,北京,2027届,
2026/12/26,民企,还没截止,互联网,秋招,研发,https://a.example/n,https://a.example/a,招满为止,北京,2027届,`;
    const records = recordsFromCsv(csv, 0, "2026-12-28");
    expect(records.map((item) => item.company)).toEqual(["刚过期", "还没截止"]);
    const stale = rowToCampusRecord({ rowIndex: 1, cells: "2026/12/01,民企,过期很久,互联网,秋招,研发,https://a.example/n,https://a.example/a,2026-12-01,北京,2027届,".split(",") })!;
    expect(mergeCampusRecords([[stale], records], "2026-12-28").map((item) => item.company)).toEqual(["还没截止", "刚过期"]);
  });
});
