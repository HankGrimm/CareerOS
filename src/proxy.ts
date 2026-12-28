import { NextRequest, NextResponse } from "next/server";

import { ensureBootstrapAdmin } from "@/lib/auth/bootstrap";
import { resolveSessionToken, SESSION_COOKIE, USER_HEADER } from "@/lib/auth/session";

const PUBLIC_ASSET_PREFIXES = ["/_next/static", "/_next/image", "/brand", "/images"];
const PUBLIC_PATHS = new Set(["/favicon.ico", "/robots.txt"]);

function isPublicAsset(pathname: string): boolean {
  return PUBLIC_PATHS.has(pathname) || PUBLIC_ASSET_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

// The browser/Docker app has no desktop session. Only the bundled sidecar enables this boundary.
export async function proxy(request: NextRequest) {
  const token = process.env.LUJIE_DESKTOP_SESSION;
  const crossSite = request.headers.get("sec-fetch-site") === "cross-site";
  if (token) {
    const origin = `http://127.0.0.1:${process.env.PORT}`;
    const requestOrigin = request.headers.get("origin");
    if (request.headers.get("host") !== new URL(origin).host ||
        (requestOrigin && requestOrigin !== origin) ||
        crossSite) {
      return new NextResponse("Forbidden", { status: 403 });
    }

    if (request.nextUrl.pathname === "/_desktop/session" &&
        request.nextUrl.searchParams.get("token") === token && request.method === "GET") {
      const response = NextResponse.redirect(new URL("/dashboard", origin));
      response.cookies.set("lujie-desktop-session", token, { httpOnly: true, sameSite: "strict", path: "/" });
      response.headers.set("Cache-Control", "no-store");
      response.headers.set("Referrer-Policy", "no-referrer");
      return response;
    }

    if (request.cookies.get("lujie-desktop-session")?.value !== token) {
      return new NextResponse("Open LuJie CareerKit from its desktop window.", {
        status: 401, headers: { "Cache-Control": "no-store" },
      });
    }
    if (request.nextUrl.pathname === "/_desktop/health") {
      return NextResponse.json({ ready: true }, { headers: { "Cache-Control": "no-store" } });
    }
    const response = NextResponse.next();
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("X-Frame-Options", "DENY");
    return response;
  }

  const { pathname } = request.nextUrl;

  // Muse / MCP ingest uses a dedicated bearer token, not a browser session.
  if (pathname === "/api/campus/ingest") {
    const requestHeaders = new Headers(request.headers);
    requestHeaders.delete(USER_HEADER);
    return NextResponse.next({ request: { headers: requestHeaders } });
  }

  // Web deployment: cross-site CSRF protection for mutating API calls.
  if (crossSite && pathname.startsWith("/api/") &&
      !["GET", "HEAD", "OPTIONS"].includes(request.method)) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  if (isPublicAsset(pathname)) return NextResponse.next();

  // Never trust a client-supplied user id header.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.delete(USER_HEADER);

  await ensureBootstrapAdmin();
  const session = await resolveSessionToken(request.cookies.get(SESSION_COOKIE)?.value);

  const isAuthRoute = pathname.startsWith("/api/auth/") || pathname === "/login";
  if (isAuthRoute) {
    if (session) requestHeaders.set(USER_HEADER, session.userId);
    return NextResponse.next({ request: { headers: requestHeaders } });
  }

  if (!session) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "请先登录。" }, { status: 401 });
    }
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    return NextResponse.redirect(loginUrl);
  }

  requestHeaders.set(USER_HEADER, session.userId);
  return NextResponse.next({ request: { headers: requestHeaders } });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
