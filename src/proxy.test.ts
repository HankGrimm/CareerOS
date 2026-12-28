import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "./proxy";

vi.mock("@/lib/auth/bootstrap", () => ({ ensureBootstrapAdmin: vi.fn(async () => {}) }));
vi.mock("@/lib/auth/session", () => ({
  SESSION_COOKIE: "careeros_session",
  USER_HEADER: "x-careeros-user-id",
  resolveSessionToken: vi.fn(async () => null),
}));

afterEach(() => vi.unstubAllEnvs());
describe("desktop HTTP boundary", () => {
  const origin = "http://127.0.0.1:43187";
  function request(path: string, headers: Record<string, string> = {}) {
    return new NextRequest(origin + path, { headers: { host: "127.0.0.1:43187", ...headers } });
  }
  it("requires login for web API and allows public assets", async () => {
    vi.stubEnv("LUJIE_DESKTOP_SESSION", "");
    expect((await proxy(request("/api/settings/ai"))).status).toBe(401);
    expect((await proxy(request("/brand/lujie-mark.svg"))).headers.get("x-middleware-next")).toBe("1");
  });
  it("lets Muse ingest posts skip the login cookie", async () => {
    vi.stubEnv("LUJIE_DESKTOP_SESSION", "");
    const request = new NextRequest(origin + "/api/campus/ingest", {
      method: "POST",
      headers: { "sec-fetch-site": "cross-site", authorization: "Bearer campus-ingest-token-ok" },
    });
    expect((await proxy(request)).headers.get("x-middleware-next")).toBe("1");
  });

  it("blocks cross-site browser writes to the local web or Docker API", async () => {
    vi.stubEnv("LUJIE_DESKTOP_SESSION", "");
    const url = origin + "/api/settings/reset-data";
    const post = (site: string) => new NextRequest(url, { method: "POST", headers: { "sec-fetch-site": site } });
    expect((await proxy(post("cross-site"))).status).toBe(403);
    expect((await proxy(post("same-origin"))).status).toBe(401);
    expect((await proxy(request("/dashboard", { "sec-fetch-site": "cross-site" }))).headers.get("location")).toBe("http://localhost:43187/login");
  });
  it("requires a session even for API reads and static routes", async () => {
    vi.stubEnv("LUJIE_DESKTOP_SESSION", "test-session");
    vi.stubEnv("PORT", "43187");
    for (const path of ["/dashboard", "/api/settings/ai", "/api/desktop/update", "/_next/static/file.js", "/_desktop/health"]) {
      expect((await proxy(request(path))).status).toBe(401);
    }
    const session = await proxy(request("/_desktop/session?token=test-session"));
    expect(session.headers.get("location")).toBe(origin + "/dashboard");
    expect(session.headers.get("set-cookie")).toContain("HttpOnly");
    expect(session.headers.get("set-cookie")).toContain("SameSite=strict");
    const cookie = "lujie-desktop-session=test-session";
    expect((await proxy(request("/_desktop/health", { cookie }))).status).toBe(200);
    expect((await proxy(request("/api/settings/ai", { cookie }))).headers.get("x-middleware-next")).toBe("1");
    expect((await proxy(request("/api/settings/ai", { cookie: "lujie-desktop-session=old-session" }))).status).toBe(401);
    const forbiddenHeaders: Record<string, string>[] = [{ origin: "https://example.com" }, { host: "example.com:43187" }, { "sec-fetch-site": "cross-site" }];
    for (const headers of forbiddenHeaders) {
      expect((await proxy(request("/api/settings/ai", { cookie, ...headers }))).status).toBe(403);
    }
  });
});
