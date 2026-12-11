import { Database } from "./db";
import type { Env } from "./db";
import { HttpError, clearBootCache, currentUser, fail, getSettings, routes, run } from "./api";
import { routes2 } from "./api2";
import { routes3 } from "./api3";
import { routes4 } from "./api4";
import { routes5 } from "./api5";
import { routes6 } from "./api6";
import { runMaintenance } from "./maintenance";
import { audit } from "./integrations";
import { CSRF_HEADER, clientIp, readCookie, verifyMetaSignature } from "./security";

export { Database };

const SECURITY_HEADERS: Record<string, string> = {
  "x-robots-tag": "noindex, nofollow, noarchive",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "cross-origin-opener-policy": "same-origin",
  "content-security-policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
    "font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
};

// Mutating requests from the browser must carry the CSRF token; these paths are
// token-authenticated instead (storefront, webhooks, public links, invites).
const CSRF_EXEMPT = [
  "/api/public/",
  "/api/webhooks/",
  "/api/invite/",
];

function match(pattern: string, pathname: string): Record<string, string> | null {
  const p = pattern.split("/");
  const s = pathname.split("/");
  if (p.length !== s.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < p.length; i++) {
    if (p[i].startsWith(":")) params[p[i].slice(1)] = decodeURIComponent(s[i]);
    else if (p[i] !== s[i]) return null;
  }
  return params;
}

async function handleApi(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const table = [...routes, ...routes2, ...routes3, ...routes4, ...routes5, ...routes6];
  let rawBody = "";
  if (req.method !== "GET" && req.method !== "DELETE") {
    rawBody = await req.clone().text();
    if (url.pathname === "/api/webhooks/meta") {
      const settings = await getSettings(env);
      if (settings.meta_app_secret) {
        const ok = await verifyMetaSignature(settings.meta_app_secret, rawBody, req.headers.get("x-hub-signature-256"));
        if (!ok) return new Response(JSON.stringify({ error: "invalid_signature" }), { status: 401, headers: { "content-type": "application/json" } });
      }
    }
  }
  let pathMatched = false;
  for (const route of table) {
    if (route.method !== req.method) continue;
    const params = match(route.path, url.pathname);
    if (!params) continue;
    pathMatched = true;
    let body: any = null;
    if (req.method !== "GET" && req.method !== "DELETE") {
      try {
        body = rawBody ? JSON.parse(rawBody) : null;
      } catch {
        body = null;
      }
    }
    try {
      // /api/session resolves the session itself inside its single batched
      // round trip; looking it up here first would double the cost.
      const user = url.pathname === "/api/session" ? null : await currentUser(env, req);
      // The public demo account is read-only at the API, not just in the UI:
      // a visitor with the shared demo password cannot change or delete data.
      if (
        user &&
        user.role === "viewer" &&
        req.method !== "GET" &&
        req.method !== "HEAD" &&
        url.pathname !== "/api/auth/logout"
      ) {
        return fail("read_only_demo_account", 403);
      }
      if (user && req.method !== "GET" && req.method !== "HEAD" && !CSRF_EXEMPT.some((p) => url.pathname.startsWith(p))) {
        const cookieToken = readCookie(req, "nx_csrf");
        const headerToken = req.headers.get(CSRF_HEADER);
        if (!cookieToken || !headerToken || cookieToken !== headerToken) {
          return fail("csrf_failed", 403);
        }
        const origin = req.headers.get("origin");
        if (origin && new URL(origin).host !== url.host) return fail("origin_mismatch", 403);
      }
      const res = await route.handler({
        req, url, env, params, user, body, query: url.searchParams,
      });
      const headers = new Headers(res.headers);
      // A file download keeps its own locked-down CSP instead of the app's.
      const isDownload = url.pathname.startsWith("/api/attachments/") && url.pathname.endsWith("/file");
      for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
        if (isDownload && k === "content-security-policy") continue;
        headers.set(k, v);
      }
      if (req.method !== "GET" && res.status < 400 && !url.pathname.startsWith("/api/webhooks")) {
        const subject = `${req.method} ${url.pathname}`;
        clearBootCache();
        await audit(env, user?.id ?? null, "api.mutation", "api", url.pathname, subject);
      }
      return new Response(res.body, { status: res.status, headers });
    } catch (err) {
      if (err instanceof HttpError) return fail(err.message, err.status);
      const message = err instanceof Error ? err.message : String(err);
      return fail(`server_error: ${message}`, 500);
    }
  }
  return fail(pathMatched ? "method_not_allowed" : "not_found", pathMatched ? 405 : 404);
}

export default {
  async scheduled(event: any, env: Env, ctx: any): Promise<void> {
    // A five-minute keep-warm ping so the first click of the day does not pay
    // a cold Durable Object start. The nightly cron still runs maintenance.
    if (event?.cron && event.cron !== "0 1 * * *") {
      ctx.waitUntil(run(env, [{ sql: "SELECT 1 AS warm" }], false).catch(() => undefined));
      return;
    }
    ctx.waitUntil(runMaintenance(env).catch(() => undefined));
  },
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/api/")) return handleApi(req, env);
    const res = await env.ASSETS.fetch(req);
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) headers.set(k, v);
    if (url.pathname === "/" || !url.pathname.includes(".")) {
      headers.set("cache-control", "no-store");
    }
    return new Response(res.body, { status: res.status, headers });
  },
};
