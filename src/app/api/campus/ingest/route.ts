import { NextResponse } from "next/server";
import { campusIngestAuthorized, campusIngestRequestSchema, campusIngestToken, ingestCampusRecords } from "@/lib/campus-sync/ingest";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: corsHeaders() });
}

export async function POST(request: Request) {
  const headers = corsHeaders();
  if (!campusIngestToken()) {
    return NextResponse.json({ error: "未配置 CAMPUS_INGEST_TOKEN，入库接口未开放。" }, { status: 503, headers });
  }
  if (!campusIngestAuthorized(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "入库令牌无效。" }, { status: 401, headers });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请求体必须是 JSON。" }, { status: 400, headers });
  }

  const parsed = campusIngestRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "岗位数据格式不正确。" }, { status: 400, headers });
  }

  try {
    const result = await ingestCampusRecords(parsed.data);
    return NextResponse.json({ ok: true, ...result }, { headers });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "写入校招池失败。" }, { status: 500, headers });
  }
}
