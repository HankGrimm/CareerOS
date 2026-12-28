#!/usr/bin/env node
/**
 * CareerOS local AI bridge.
 *
 * Chrome blocks a public site (https://resume.yuzhiying.xyz) from sending
 * credentialed POST requests to intranet hosts (Private Network Access).
 * This process binds 127.0.0.1 only, answers the PNA preflight, and forwards
 * Authorization + JSON to the real OpenAI-compatible gateway.
 *
 *   node local-ai-bridge.mjs
 *
 * Then keep this window open and retry 「测试连接」 in CareerOS.
 */

import http from "node:http";

const PORT = Number(process.env.CAREEROS_BRIDGE_PORT || 18787);
const HOST = "127.0.0.1";

function allowedOrigin(origin) {
  if (!origin) return false;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true;
  try {
    const host = new URL(origin).hostname;
    return host === "resume.yuzhiying.xyz" || host.endsWith(".yuzhiying.xyz") || host.endsWith(".careeros.app");
  } catch {
    return false;
  }
}

function applyCors(req, res) {
  const origin = req.headers.origin || "";
  if (allowedOrigin(origin)) res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-CareerOS-Upstream");
  res.setHeader("Access-Control-Allow-Private-Network", "true");
  res.setHeader("Access-Control-Max-Age", "86400");
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function send(res, status, body, type = "application/json") {
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, { "Content-Type": `${type}; charset=utf-8` });
  res.end(payload);
}

function normalizeUpstream(value) {
  if (!value || typeof value !== "string") return "";
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    return url.toString().replace(/\/+$/, "");
  } catch {
    return "";
  }
}

const server = http.createServer(async (req, res) => {
  applyCors(req, res);

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const path = (req.url || "/").split("?")[0];
  if (req.method === "GET" && (path === "/health" || path === "/")) {
    send(res, 200, { ok: true, service: "careeros-local-ai-bridge", port: PORT });
    return;
  }

  const upstreamBase = normalizeUpstream(req.headers["x-careeros-upstream"]);
  if (!upstreamBase) {
    send(res, 400, { error: { message: "缺少 X-CareerOS-Upstream（上游 Base URL）。", type: "bridge_error" } });
    return;
  }

  const targetPath = path.startsWith("/v1/") ? path.slice(3) : path;
  const target = `${upstreamBase}${targetPath.startsWith("/") ? targetPath : `/${targetPath}`}`;
  const headers = { Accept: "application/json" };
  if (req.headers.authorization) headers.Authorization = req.headers.authorization;
  if (req.headers["content-type"]) headers["Content-Type"] = req.headers["content-type"];

  try {
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : await readBody(req);
    const upstream = await fetch(target, {
      method: req.method,
      headers,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(90_000),
    });
    const raw = Buffer.from(await upstream.arrayBuffer());
    res.writeHead(upstream.status, {
      "Content-Type": upstream.headers.get("content-type") || "application/json; charset=utf-8",
    });
    res.end(raw);
  } catch (error) {
    send(res, 502, {
      error: {
        message: error instanceof Error ? error.message : "本机桥接无法连接上游。",
        type: "bridge_error",
      },
    });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`CareerOS local AI bridge listening on http://${HOST}:${PORT}`);
  console.log("Keep this window open, then retry 测试连接 in CareerOS.");
});
