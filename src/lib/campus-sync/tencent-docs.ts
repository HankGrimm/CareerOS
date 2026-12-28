import { POTATO_FILE_ID, POTATO_SHEET_ID } from "./parse-potato";

const DEFAULT_ENDPOINT = "https://docs.qq.com/api/v6/sheet/mcp";
const ROW_CHUNK = 800;
const LAST_COLUMN = 11;

export type SheetInfo = {
  sheet_id: string;
  used_range?: { row_count?: number; col_count?: number };
};

export async function fetchPotatoSheetCsv(options: {
  token?: string;
  endpoint?: string;
  onProgress?: (loaded: number, total: number) => void;
} = {}) {
  const token = options.token ?? process.env.TENCENT_DOCS_ACCESS_TOKEN ?? process.env.TDOC_OAUTH_ACCESS_TOKEN ?? "";
  if (!token) {
    throw new Error("未配置腾讯文档访问令牌。请设置 TENCENT_DOCS_ACCESS_TOKEN，或在已授权腾讯文档的环境中同步。");
  }
  const endpoint = options.endpoint ?? process.env.TENCENT_DOCS_SHEET_MCP ?? DEFAULT_ENDPOINT;
  const sheets = await callSheetTool< { sheets?: SheetInfo[] } >(endpoint, token, "get_sheet_info", {
    file_id: POTATO_FILE_ID,
  });
  const sheet = sheets.sheets?.find((item) => item.sheet_id === POTATO_SHEET_ID) ?? sheets.sheets?.[0];
  const totalRows = Math.max(1, sheet?.used_range?.row_count ?? 1);
  const chunks: string[] = [];
  for (let start = 0; start < totalRows; start += ROW_CHUNK) {
    const end = Math.min(totalRows - 1, start + ROW_CHUNK - 1);
    const page = await callSheetTool<{ csv_data?: string }>(endpoint, token, "get_cell_data", {
      file_id: POTATO_FILE_ID,
      sheet_id: POTATO_SHEET_ID,
      start_row: start,
      start_col: 0,
      end_row: end,
      end_col: LAST_COLUMN,
      return_csv: true,
    });
    if (!page.csv_data) throw new Error(`腾讯文档第 ${start + 1}-${end + 1} 行没有返回 CSV。`);
    chunks.push(page.csv_data);
    options.onProgress?.(end + 1, totalRows);
  }
  return { csv: chunks.join("\n"), totalRows };
}

async function callSheetTool<T>(endpoint: string, token: string, name: string, arguments_: Record<string, unknown>) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: arguments_ },
    }),
  });
  const raw = await response.text();
  if (!response.ok) throw new Error(`腾讯文档接口失败：HTTP ${response.status}`);
  const payload = parseMcpResponse(raw) as {
    error?: { message?: string };
    result?: { structuredContent?: T; content?: Array<{ text?: string }> };
  };
  if (payload.error) throw new Error(payload.error.message || "腾讯文档接口返回错误。");
  if (payload.result?.structuredContent) return payload.result.structuredContent;
  const text = payload.result?.content?.find((item) => item.text)?.text;
  if (text) return JSON.parse(text) as T;
  throw new Error("腾讯文档接口没有返回表格数据。");
}

function parseMcpResponse(raw: string) {
  const trimmed = raw.trim();
  if (trimmed.startsWith("{")) return JSON.parse(trimmed) as unknown;
  const dataLines = trimmed.split(/\r?\n/).filter((line) => line.startsWith("data:"));
  for (const line of dataLines.reverse()) {
    const chunk = line.slice(5).trim();
    try {
      return JSON.parse(chunk) as unknown;
    } catch {
      continue;
    }
  }
  throw new Error("腾讯文档接口返回无法解析。");
}
