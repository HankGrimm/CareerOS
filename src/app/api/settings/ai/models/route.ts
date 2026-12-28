import { getEffectiveAiRuntimeSettings } from "@/lib/repository";
import { detectGatewayProtocol, fetchGatewayModels } from "@/lib/ai/gateway-probe";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const settings = await getEffectiveAiRuntimeSettings();
    const body = (await request.json().catch(() => ({}))) as { baseUrl?: string; action?: string };
    const baseUrl = typeof body.baseUrl === "string" && body.baseUrl.trim() ? body.baseUrl : settings.baseUrl;
    const apiKey = settings.apiKey;

    if (body.action === "detect") {
      const result = await detectGatewayProtocol({ baseUrl, apiKey });
      return Response.json(result);
    }

    const listed = await fetchGatewayModels({ baseUrl, apiKey });
    return Response.json(listed);
  } catch (error) {
    return Response.json(
      { message: error instanceof Error ? error.message : "无法拉取模型列表。" },
      { status: 400 },
    );
  }
}
