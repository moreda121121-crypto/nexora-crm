import { Database } from "./db";
import type { Env } from "./db";
import { HttpError, currentUser, fail, routes } from "./api";
import { routes2 } from "./api2";
import { routes3 } from "./api3";
import { audit } from "./integrations";

export { Database };

const NOINDEX = {
  "x-robots-tag": "noindex, nofollow, noarchive",
};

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
  const table = [...routes, ...routes2, ...routes3];
  let pathMatched = false;
  for (const route of table) {
    if (route.method !== req.method) continue;
    const params = match(route.path, url.pathname);
    if (!params) continue;
    pathMatched = true;
    let body: any = null;
    if (req.method !== "GET" && req.method !== "DELETE") {
      try {
        body = await req.json();
      } catch {
        body = null;
      }
    }
    try {
      const user = await currentUser(env, req);
      const res = await route.handler({
        req, url, env, params, user, body, query: url.searchParams,
      });
      const headers = new Headers(res.headers);
      for (const [k, v] of Object.entries(NOINDEX)) headers.set(k, v);
      if (req.method !== "GET" && res.status < 400 && !url.pathname.startsWith("/api/webhooks")) {
        const subject = `${req.method} ${url.pathname}`;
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
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/api/")) return handleApi(req, env);
    const res = await env.ASSETS.fetch(req);
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(NOINDEX)) headers.set(k, v);
    if (url.pathname === "/" || !url.pathname.includes(".")) {
      headers.set("cache-control", "no-store");
    }
    return new Response(res.body, { status: res.status, headers });
  },
};
