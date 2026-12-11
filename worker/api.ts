// NEXORA CRM — HTTP API (core: auth, workspace, contacts, companies, leads, deals, overview)
import type { Env, Stmt } from "./db";
import { buildSeed, clearSeed } from "./seed";
import { newRecoveryCodes, newTotpSecret, otpauthUrl, verifyTotp } from "./totp";
import { CSRF_COOKIE, clearRateLimit, clientIp, csrfCookie, normPhone, passwordProblem, randomToken, rateLimit, readCookie as readCsrfCookie } from "./security";

export type Ctx = {
  req: Request;
  url: URL;
  env: Env;
  params: Record<string, string>;
  user: any | null;
  body: any;
  query: URLSearchParams;
};
export type Route = { method: string; path: string; handler: (c: Ctx) => Promise<Response> | Response };

export const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });

export const fail = (message: string, status = 400) => json({ error: message }, status);

export const uid = (prefix: string) => `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
export const nowIso = () => new Date().toISOString();

// wipe empties the database behind the place, which is how a deleted place is
// taken apart. It is only ever reached from the places route, never from a request
// that came in through a place's own link.
export async function run(env: Env, statements: Stmt[], transaction = true, wipe = false): Promise<any[][]> {
  // One database per place. No place on the request means the original
  // workspace, so nothing that works today changes behaviour.
  const stub = env.DB.get(env.DB.idFromName(env.PLACE || "global"));
  const res = await stub.fetch("https://do/rpc", {
    method: "POST",
    body: JSON.stringify({ statements, transaction, wipe }),
  });
  const data: any = await res.json();
  if (data.error) throw new Error(data.message || data.error);
  return data.results as any[][];
}

export async function all<T = any>(env: Env, sql: string, params: unknown[] = []): Promise<T[]> {
  const [rows] = await run(env, [{ sql, params }], false);
  return (rows ?? []) as T[];
}

export async function one<T = any>(env: Env, sql: string, params: unknown[] = []): Promise<T | null> {
  const rows = await all<T>(env, sql, params);
  return rows.length ? rows[0] : null;
}

export async function exec(env: Env, sql: string, params: unknown[] = []): Promise<void> {
  await run(env, [{ sql, params }], false);
}

// ── passwords ───────────────────────────────────────────────────────────────
const enc = new TextEncoder();
const hex = (buf: ArrayBuffer) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

export async function hashPassword(password: string, saltHex?: string): Promise<string> {
  const salt = saltHex ?? hex(crypto.getRandomValues(new Uint8Array(16)).buffer as ArrayBuffer);
  const saltBytes = new Uint8Array(salt.match(/.{2}/g)!.map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: saltBytes, iterations: 100000, hash: "SHA-256" },
    key,
    256
  );
  return `pbkdf2$100000$${salt}$${hex(bits)}`;
}

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  if (!stored) return false;
  const parts = stored.split("$");
  if (parts.length !== 4) return false;
  const candidate = await hashPassword(password, parts[2]);
  return candidate === stored;
}

const SESSION_COOKIE = "nexora_session";

function readCookie(req: Request, name: string): string | null {
  const raw = req.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

// A place keeps its session under its own link, so one phone can be signed in to
// the original workspace and to a place at the same time without either cookie
// knocking the other out.
export function cookiePath(env: any): string {
  const place = String(env?.PLACE || "");
  return place.startsWith("place:") ? `/p/${place.slice(6)}` : "/";
}

// The name carries the place as well as the path. With one shared name, the
// browser sent the original workspace's cookie with a login on a place, and the
// login retired it — signing into a shop silently signed you out of the other.
export function sessionName(env: any): string {
  const place = String(env?.PLACE || "");
  return place.startsWith("place:") ? `${SESSION_COOKIE}_p_${place.slice(6)}` : SESSION_COOKIE;
}

export function sessionCookie(token: string, maxAge = 60 * 60 * 24 * 30, path = "/", name = SESSION_COOKIE): string {
  return `${name}=${encodeURIComponent(token)}; Path=${path}; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}
export const clearCookie = (env?: any) =>
  `${env ? sessionName(env) : SESSION_COOKIE}=; Path=${env ? cookiePath(env) : "/"}; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

export async function currentUser(env: Env, req: Request): Promise<any | null> {
  const token = readCookie(req, sessionName(env));
  if (!token) return null;
  const row = await one(
    env,
    `SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token = ? AND u.status = 'active'`,
    [token]
  );
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) return null;
  return row;
}

export async function permissionsFor(env: Env, role: string): Promise<string[]> {
  const row = await one<{ value: string }>(env, "SELECT value FROM settings WHERE key = 'role_permissions'");
  const map = row ? JSON.parse(row.value) : {};
  return map[role] ?? [];
}

export async function can(env: Env, user: any, perm: string): Promise<boolean> {
  if (!user) return false;
  const perms = await permissionsFor(env, user.role);
  return perms.includes(perm);
}

export function requireUser(c: Ctx): any {
  if (!c.user) throw new HttpError("unauthorized", 401);
  return c.user;
}

export class HttpError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

async function logActivity(env: Env, actorId: string | null, kind: string, subject: string, entityType = "", entityId = "") {
  await exec(env, "INSERT INTO activity (id, actor_id, kind, subject, entity_type, entity_id, created_at) VALUES (?,?,?,?,?,?,?)", [
    uid("act"), actorId, kind, subject, entityType, entityId, nowIso(),
  ]);
}

const WS_DEFAULTS: Record<string, string> = {
  workspace_name: "NEXORA CRM",
  workspace_plan: "Growth",
  currency: "EGP",
  timezone: "Africa/Cairo",
  default_locale: "en",
  storefront_name: "NEXORA Studio",
  storefront_tagline: "Software that earns its place.",
  storefront_accent: "#6D3BF5",
  storefront_whatsapp: "+20 100 448 3199",
  storefront_currency: "EGP",
  storefront_products: JSON.stringify([
    { id: "p1", name: "Launch site", name_ar: "موقع إطلاق", price: 24000, desc: "Five pages, bilingual, CMS-ready", desc_ar: "خمس صفحات، عربي وإنجليزي، جاهز للإدارة" },
    { id: "p2", name: "CRM setup", name_ar: "إعداد نظام CRM", price: 38000, desc: "Pipeline, contacts, invoices, training", desc_ar: "خط مبيعات، جهات اتصال، فواتير، تدريب" },
    { id: "p3", name: "Storefront", name_ar: "متجر إلكتروني", price: 52000, desc: "Catalogue, cart, orders into the CRM", desc_ar: "كتالوج، سلة، طلبات تدخل النظام" },
  ]),
};

// Settings that may leave the server: everything else that looks like a
// credential is replaced with a marker so a client never receives a secret.
const PUBLIC_SETTING_KEYS = new Set(["storefront_public_key", "role_permissions"]);
const SECRET_LOOKING = /(key|token|secret|password)/i;
export function redactSettings(settings: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(settings)) {
    if (!PUBLIC_SETTING_KEYS.has(key) && SECRET_LOOKING.test(key)) {
      out[key] = value ? "••••••••" : "";
    } else {
      out[key] = value;
    }
  }
  return out;
}

export async function getSettings(env: Env): Promise<Record<string, string>> {
  const rows = await all<{ key: string; value: string }>(env, "SELECT key, value FROM settings");
  const map: Record<string, string> = { ...WS_DEFAULTS };
  for (const r of rows) map[r.key] = r.value;
  return map;
}


// ── boot payload: one Durable Object round trip, plus a short isolate cache ──
// The first screen used to cost one DO wake for /api/auth/state and another for
// /api/bootstrap, with the bootstrap itself fanning out to six more calls. The
// session route below answers both questions from a single batched run().
const BOOT_TTL_MS = 20_000;
const bootCache = new Map<string, { at: number; data: any }>();
export function clearBootCache() {
  bootCache.clear();
}

export function composeBoot(
  user: any,
  settingsRows: { key: string; value: string }[],
  users: any[],
  teams: any[],
  stages: any[],
  demoRow: any
) {
  const settings: Record<string, string> = { ...WS_DEFAULTS };
  for (const r of settingsRows) settings[r.key] = r.value;
  let roleMap: Record<string, string[]> = {};
  try {
    roleMap = JSON.parse(settings.role_permissions || "{}");
  } catch {
    roleMap = {};
  }
  return {
    me: {
      id: user.id, name: user.name, name_ar: user.name_ar, email: user.email, role: user.role,
      title: user.title, title_ar: user.title_ar, team_id: user.team_id, manager_id: user.manager_id,
      quota_monthly: user.quota_monthly, hue: user.hue, phone: user.phone,
      permissions: roleMap[user.role] ?? [],
    },
    users, teams, stages,
    settings: redactSettings(settings),
    demo: { seeded: (demoRow?.n ?? 0) > 0 },
    rolePermissions: roleMap,
  };
}

const BOOT_STATEMENTS: Stmt[] = [
  { sql: "SELECT key, value FROM settings" },
  { sql: "SELECT id,name,name_ar,email,role,title,title_ar,team_id,manager_id,status,hue,quota_monthly,phone FROM users ORDER BY created_at" },
  { sql: "SELECT * FROM teams ORDER BY created_at" },
  { sql: "SELECT * FROM stages ORDER BY position" },
  { sql: "SELECT COUNT(*) AS n FROM contacts WHERE is_demo = 1" },
];

// ── routes: auth & workspace ────────────────────────────────────────────────
export const routes: Route[] = [
  {
    method: "GET",
    path: "/api/auth/state",
    handler: async ({ env, req }) => {
      const users = await one<{ n: number }>(env, "SELECT COUNT(*) AS n FROM users");
      const me = await currentUser(env, req);
      const settings = await getSettings(env);
      const csrf = readCsrfCookie(req, CSRF_COOKIE) || randomToken(24);
      return json(
        {
          needsSetup: !users || users.n === 0,
          signedIn: !!me,
          workspaceName: settings.workspace_name,
        },
        200,
        { "set-cookie": csrfCookie(csrf) }
      );
    },
  },
  {
    method: "POST",
    path: "/api/auth/setup",
    handler: async ({ env, body }) => {
      const users = await one<{ n: number }>(env, "SELECT COUNT(*) AS n FROM users");
      if (users && users.n > 0) return fail("workspace_already_setup", 409);
      const name = String(body?.name || "").trim();
      const email = String(body?.email || "").trim().toLowerCase();
      const password = String(body?.password || "");
      if (!name || !email.includes("@")) return fail("invalid_input");
      const weak = passwordProblem(password);
      if (weak) return fail(weak);
      const id = uid("usr");
      const hash = await hashPassword(password);
      const statements: Stmt[] = [
        {
          sql: "INSERT INTO users (id,name,email,password_hash,role,title,status,hue,created_at,is_demo) VALUES (?,?,?,?,?,?,?,?,?,0)",
          params: [id, name, email, hash, "owner", "Workspace owner", "active", 265, nowIso()],
        },
        { sql: "UPDATE settings SET value = ? WHERE key = 'workspace_name'", params: [body?.workspaceName || "NEXORA CRM"] },
      ];
      await run(env, statements);
      const token = hex(crypto.getRandomValues(new Uint8Array(32)).buffer as ArrayBuffer);
      await exec(env, "INSERT INTO sessions (token,user_id,created_at,expires_at) VALUES (?,?,?,?)", [
        token, id, nowIso(), new Date(Date.now() + 30 * 864e5).toISOString(),
      ]);
      return json({ ok: true }, 200, { "set-cookie": sessionCookie(token, undefined, cookiePath(env), sessionName(env)) });
    },
  },
  {
    method: "POST",
    path: "/api/auth/login",
    handler: async ({ env, body, req }) => {
      const email = String(body?.email || "").trim().toLowerCase();
      const password = String(body?.password || "");
      const ip = clientIp(req);
      const limit = await rateLimit(env, `login:${ip}:${email}`, 5, 600, 900);
      if (!limit.allowed) {
        return json({ error: "too_many_attempts", retry_after: limit.retry_after }, 429, {
          "retry-after": String(limit.retry_after || 60),
        });
      }
      // An address someone has typed for days keeps working: aliases resolve to
      // the same account, so changing a login never locks a person out.
      let user = await one<any>(env, "SELECT * FROM users WHERE lower(email) = ?", [email]);
      // A person can also sign in with the phone number the admin typed for
      // them, in whatever shape they type it: 01129430899, 1129430899,
      // +201129430899, or with spaces and dashes. Both sides are normalised
      // first, so the country code and the leading 0 cannot keep anyone out.
      if (!user) {
        const typedPhone = normPhone(body?.email);
        if (typedPhone.length >= 7) {
          const withPhone = await all<any>(env, "SELECT * FROM users WHERE phone IS NOT NULL AND phone <> ''");
          const hits = withPhone.filter((u) => normPhone(u.phone) === typedPhone);
          // Two rows on one number would be an ambiguous login: refuse rather
          // than pick one, exactly like a duplicated name.
          if (hits.length === 1) user = hits[0];
        }
      }
      if (!user) {
        const alias = await one<any>(env, "SELECT user_id FROM login_aliases WHERE lower(email) = ?", [email]);
        if (alias) user = await one<any>(env, "SELECT * FROM users WHERE id = ?", [String(alias.user_id)]);
      }
      // And by the name on the record, which is what he types now. A name is
      // unique at creation, and a legacy duplicate never signs in by name: the
      // match has to be exactly one person before it is allowed.
      if (!user) {
        const typed = String(body?.email || "").trim();
        if (typed.length >= 2) {
          const byName = await all<any>(env, "SELECT * FROM users WHERE lower(trim(name)) = lower(trim(?))", [typed]);
          if (byName.length === 1) user = byName[0];
        }
      }
      if (!user || user.status !== "active") return fail("invalid_credentials", 401);
      if (!(await verifyPassword(password, user.password_hash))) return fail("invalid_credentials", 401);
      await clearRateLimit(env, `login:${ip}:${email}`);
      // Two-factor: a password alone never mints a session when TOTP is on. The
      // client gets a short-lived ticket and must present a valid code.
      if (Number(user.totp_enabled) === 1) {
        const ticket = randomToken(24);
        await exec(env, "INSERT INTO login_tickets (token,user_id,created_at,expires_at,attempts) VALUES (?,?,?,?,0)", [
          ticket, user.id, nowIso(), new Date(Date.now() + 5 * 60 * 1000).toISOString(),
        ]);
        return json({ twofa: true, ticket });
      }
      // Session rotation: the token presented by this browser is retired and a
      // fresh one issued, so a stolen cookie cannot survive a re-login.
      const presented = readCsrfCookie(req, "nexora_session");
      const token = randomToken(32);
      const expires = new Date(Date.now() + 30 * 864e5).toISOString();
      const statements: Stmt[] = [];
      if (presented) statements.push({ sql: "DELETE FROM sessions WHERE token = ?", params: [presented] });
      statements.push({
        sql: "INSERT INTO sessions (token,user_id,created_at,expires_at,last_seen_at,user_agent,ip) VALUES (?,?,?,?,?,?,?)",
        params: [token, user.id, nowIso(), expires, nowIso(), (req.headers.get("user-agent") || "").slice(0, 200), clientIp(req)],
      });
      statements.push({ sql: "UPDATE users SET last_login_at = ? WHERE id = ?", params: [nowIso(), user.id] });
      await run(env, statements);
      const csrf = readCsrfCookie(req, CSRF_COOKIE) || randomToken(24);
      return json({ ok: true }, 200, {
        "set-cookie": `${sessionCookie(token, undefined, cookiePath(env), sessionName(env)).split(", ").join(", ")}, ${csrfCookie(csrf)}`,
      });
    },
  },
  {
    method: "POST",
    path: "/api/auth/logout",
    handler: async ({ env, req }) => {
      const token = readCookie(req, sessionName(env));
      if (token) await exec(env, "DELETE FROM sessions WHERE token = ?", [token]);
      return json({ ok: true }, 200, { "set-cookie": clearCookie(env) });
    },
  },
  {
    method: "GET",
    path: "/api/bootstrap",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      const cached = bootCache.get(user.id);
      if (cached && Date.now() - cached.at < BOOT_TTL_MS) return json(cached.data);
      const [settingsRows, users, teams, stages, demoRows] = await run(env, BOOT_STATEMENTS, false);
      const data = composeBoot(user, (settingsRows ?? []) as any, (users ?? []) as any, (teams ?? []) as any, (stages ?? []) as any, (demoRows ?? [])[0]);
      bootCache.set(user.id, { at: Date.now(), data });
      return json(data);
    },
  },
  {
    method: "GET",
    path: "/api/session",
    handler: async ({ env, req }) => {
      // Everything the first paint needs, in one Durable Object round trip:
      // is the workspace set up, is this visitor signed in, and if so the boot
      // payload itself. /api/auth/state + /api/bootstrap used to cost two cold
      // wakes and seven statements; this costs one wake and seven statements
      // batched into a single RPC.
      const token = readCookie(req, sessionName(env));
      const results = await run(
        env,
        [
          { sql: "SELECT COUNT(*) AS n FROM users" },
          {
            sql: `SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id
                  WHERE s.token = ? AND u.status = 'active'`,
            params: [token ?? ""],
          },
          ...BOOT_STATEMENTS,
        ],
        false
      );
      const [countRows, userRows, settingsRows, users, teams, stages, demoRows] = results;
      const csrf = readCsrfCookie(req, CSRF_COOKIE) || randomToken(24);
      const headers = { "set-cookie": csrfCookie(csrf) };
      const row = (userRows ?? [])[0] as any;
      const valid = row && new Date(row.expires_at).getTime() >= Date.now();
      const needsSetup = !(countRows ?? [])[0] || Number((countRows ?? [])[0].n) === 0;
      if (!valid) {
        const settings: Record<string, string> = { ...WS_DEFAULTS };
        for (const r of ((settingsRows ?? []) as any[])) settings[r.key] = r.value;
        return json({ needsSetup, signedIn: false, workspaceName: settings.workspace_name }, 200, headers);
      }
      const data = composeBoot(row, (settingsRows ?? []) as any, (users ?? []) as any, (teams ?? []) as any, (stages ?? []) as any, (demoRows ?? [])[0]);
      bootCache.set(row.id, { at: Date.now(), data });
      return json({ needsSetup: false, signedIn: true, boot: data }, 200, headers);
    },
  },
  {
    method: "PATCH",
    path: "/api/me",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      const fields: string[] = [];
      const params: unknown[] = [];
      for (const key of ["name", "name_ar", "title", "title_ar", "phone"]) {
        if (body?.[key] !== undefined) { fields.push(`${key} = ?`); params.push(body[key]); }
      }
      if (body?.password) {
        if (String(body.password).length < 8) return fail("password_too_short");
        fields.push("password_hash = ?");
        params.push(await hashPassword(String(body.password)));
      }
      if (!fields.length) return fail("nothing_to_update");
      params.push(user.id);
      await exec(env, `UPDATE users SET ${fields.join(", ")} WHERE id = ?`, params);
      return json({ ok: true });
    },
  },
  // ── overview ─────────────────────────────────────────────────────────────
  {
    method: "GET",
    path: "/api/overview",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      const monthStart = new Date();
      monthStart.setUTCDate(1); monthStart.setUTCHours(0, 0, 0, 0);
      // One round trip to the Durable Object instead of seven: the overview is
      // the first screen, so its latency is the app's first impression.
      const results = await run(env, [
        {
          sql: `SELECT
            (SELECT COUNT(*) FROM contacts WHERE deleted_at IS NULL) AS contacts,
            (SELECT COUNT(*) FROM contacts WHERE deleted_at IS NULL AND relationship = 'customer') AS customers,
            (SELECT COUNT(*) FROM contacts WHERE deleted_at IS NULL AND relationship = 'prospect') AS prospects,
            (SELECT COUNT(*) FROM companies WHERE deleted_at IS NULL) AS companies,
            (SELECT COUNT(*) FROM contacts WHERE deleted_at IS NULL AND created_at >= ?) AS contacts_month,
            (SELECT COUNT(*) FROM tasks WHERE status = 'open') AS tasks_open,
            (SELECT COUNT(*) FROM tasks WHERE status = 'open' AND due_date < ?) AS tasks_overdue,
            (SELECT COALESCE(SUM(value),0) FROM deals WHERE stage_id NOT IN ('won','lost')) AS open_pipeline,
            (SELECT COALESCE(SUM(value),0) FROM deals WHERE stage_id = 'won' AND won_at >= ?) AS won_month,
            (SELECT COALESCE(SUM(value),0) FROM deals WHERE stage_id = 'won') AS won_total,
            (SELECT COUNT(*) FROM deals WHERE stage_id = 'won') AS won_count,
            (SELECT COUNT(*) FROM deals WHERE stage_id = 'lost') AS lost_count,
            (SELECT COUNT(*) FROM invoices WHERE status = 'paid') AS invoices_paid,
            (SELECT COALESCE(SUM(i.qty * i.unit_price),0) FROM invoice_items i JOIN invoices v ON v.id = i.invoice_id WHERE v.status = 'paid') AS revenue_paid,
            (SELECT COALESCE(SUM(i.qty * i.unit_price),0) FROM invoice_items i JOIN invoices v ON v.id = i.invoice_id WHERE v.status = 'sent') AS revenue_outstanding`,
          params: [monthStart.toISOString(), new Date().toISOString().slice(0, 10), monthStart.toISOString()],
        },
        {
          sql: `SELECT s.key, s.name_en, s.name_ar, s.color, s.probability,
                   COUNT(d.id) AS count, COALESCE(SUM(d.value),0) AS value
                  FROM stages s LEFT JOIN deals d ON d.stage_id = s.key
                  GROUP BY s.key ORDER BY s.position`,
        },
        {
          sql: `SELECT substr(created_at,1,7) AS month, COUNT(*) AS contacts FROM contacts
                  WHERE deleted_at IS NULL GROUP BY month ORDER BY month DESC LIMIT 6`,
        },
        {
          sql: `SELECT a.*, u.name AS actor_name, u.hue AS actor_hue FROM activity a
                  LEFT JOIN users u ON u.id = a.actor_id ORDER BY a.created_at DESC LIMIT 12`,
        },
        {
          sql: `SELECT t.*, c.name AS contact_name, u.name AS assignee_name FROM tasks t
                  LEFT JOIN contacts c ON c.id = t.contact_id LEFT JOIN users u ON u.id = t.assignee_id
                  WHERE t.status = 'open' AND t.deleted_at IS NULL ORDER BY t.due_date LIMIT 6`,
        },
        {
          sql: `SELECT e.*, c.name AS contact_name FROM events e LEFT JOIN contacts c ON c.id = e.contact_id
                  WHERE e.start_at >= ? AND e.deleted_at IS NULL ORDER BY e.start_at LIMIT 5`,
          params: [new Date(Date.now() - 3600_000).toISOString()],
        },
        {
          sql: `SELECT (SELECT COUNT(*) FROM conversations WHERE unread > 0) AS unread,
                       (SELECT COUNT(*) FROM conversations WHERE status != 'closed') AS open_conversations`,
        },
      ], false);
      const totals = (results[0] && results[0][0]) || {};
      const pipeline = results[1] || [];
      const trend = results[2] || [];
      const activity = results[3] || [];
      const tasks = results[4] || [];
      const events = results[5] || [];
      const conv = (results[6] && results[6][0]) || null;
      const wonRate = totals.won_count + totals.lost_count > 0
        ? Math.round((totals.won_count / (totals.won_count + totals.lost_count)) * 100) : 0;
      return json({
        totals: { ...totals, win_rate: wonRate, unread: conv?.unread ?? 0, open_conversations: conv?.open_conversations ?? 0 },
        pipeline,
        trend: trend.reverse(),
        activity,
        tasks,
        events,
      });
    },
  },
  // ── contacts ─────────────────────────────────────────────────────────────
  {
    method: "GET",
    path: "/api/contacts",
    handler: async ({ env, user, query }) => {
      requireUser({ env, user } as Ctx);
      const q = (query.get("q") || "").trim();
      const rel = query.get("relationship") || "";
      const owner = query.get("owner") || "";
      const page = Math.max(1, parseInt(query.get("page") || "1", 10));
      const pageSize = Math.min(50, Math.max(5, parseInt(query.get("pageSize") || "8", 10)));
      const where: string[] = ["1=1"];
      const params: unknown[] = [];
      if (q) {
        where.push("(c.name LIKE ? OR c.email LIKE ? OR c.phone LIKE ? OR m.name LIKE ? OR c.title LIKE ?)");
        const like = `%${q}%`;
        params.push(like, like, like, like, like);
      }
      where.push("c.deleted_at IS NULL");
      if (rel) { where.push("c.relationship = ?"); params.push(rel); }
      if (owner) { where.push("c.owner_id = ?"); params.push(owner); }
      const clause = where.join(" AND ");
      const [rows, total, facets] = await Promise.all([
        all(env, `SELECT c.*, m.name AS company_name, m.name_ar AS company_name_ar, u.name AS owner_name, u.name_ar AS owner_name_ar, u.hue AS owner_hue
                  FROM contacts c LEFT JOIN companies m ON m.id = c.company_id LEFT JOIN users u ON u.id = c.owner_id
                  WHERE ${clause} ORDER BY c.created_at DESC LIMIT ? OFFSET ?`, [...params, pageSize, (page - 1) * pageSize]),
        one<{ n: number }>(env, `SELECT COUNT(*) AS n FROM contacts c LEFT JOIN companies m ON m.id = c.company_id WHERE ${clause}`, params),
        one<any>(env, `SELECT (SELECT COUNT(*) FROM contacts WHERE deleted_at IS NULL) AS all_count,
                        (SELECT COUNT(*) FROM contacts WHERE relationship = 'customer' AND deleted_at IS NULL) AS customers,
                        (SELECT COUNT(*) FROM contacts WHERE relationship = 'prospect' AND deleted_at IS NULL) AS prospects,
                        (SELECT COUNT(*) FROM companies WHERE deleted_at IS NULL) AS companies`),
      ]);
      return json({ rows, total: total?.n ?? 0, page, pageSize, facets });
    },
  },
  {
    method: "POST",
    path: "/api/contacts",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "edit_records"))) return fail("forbidden", 403);
      const name = String(body?.name || "").trim();
      if (!name) return fail("name_required");
      const id = uid("con");
      let companyId = body?.company_id || null;
      if (!companyId && body?.company_name) {
        const existing = await one<any>(env, "SELECT id FROM companies WHERE lower(name) = lower(?)", [String(body.company_name).trim()]);
        if (existing) companyId = existing.id;
        else {
          companyId = uid("cmp");
          await exec(env, "INSERT INTO companies (id,name,industry,city,country,owner_id,created_at,is_demo) VALUES (?,?,?,?,?,?,?,0)", [
            companyId, String(body.company_name).trim(), body?.industry || "", body?.city || "", "Egypt", user.id, nowIso(),
          ]);
        }
      }
      await exec(
        env,
        `INSERT INTO contacts (id,name,name_ar,title,title_ar,company_id,email,phone,relationship,owner_id,source,tags,notes,last_activity_at,created_at,updated_at,is_demo)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)`,
        [id, name, body?.name_ar || "", body?.title || "", body?.title_ar || "", companyId, body?.email || "", body?.phone || "",
         body?.relationship || "prospect", body?.owner_id || user.id, body?.source || "Manual", body?.tags || "", body?.notes || "",
         nowIso(), nowIso(), nowIso()]
      );
      await logActivity(env, user.id, "contact", `created contact ${name}`, "contact", id);
      const [row] = await all(env, `SELECT c.*, m.name AS company_name, u.name AS owner_name FROM contacts c
        LEFT JOIN companies m ON m.id = c.company_id LEFT JOIN users u ON u.id = c.owner_id WHERE c.id = ?`, [id]);
      // Every invoice is tied to the contact by id, never by the name copied onto
      // the row, so renaming a customer or having two customers with one name
      // cannot mix their history. The totals are summed from the lines here so
      // this view and the invoice list cannot drift apart.
      const invoices = row
        ? await all<any>(env, `SELECT i.id, i.number, i.issue_date, i.status, i.currency,
              COALESCE(i.discount, 0) AS discount, COALESCE(i.tax_rate, 0) AS tax_rate,
              COALESCE((SELECT SUM(qty * unit_price) FROM invoice_items WHERE invoice_id = i.id), 0) AS subtotal
            FROM invoices i WHERE i.contact_id = ? AND i.deleted_at IS NULL
            ORDER BY i.issue_date DESC, i.created_at DESC LIMIT 500`, [id])
        : [];
      const withTotals = invoices.map((inv) => {
        const subtotal = Number(inv.subtotal) || 0;
        const discount = Number(inv.discount) || 0;
        const tax = ((subtotal - discount) * (Number(inv.tax_rate) || 0)) / 100;
        return { ...inv, subtotal, total: Math.round((subtotal - discount + tax) * 100) / 100 };
      });
      const spent = withTotals
        .filter((inv) => String(inv.status) === "paid")
        .reduce((sum, inv) => sum + Number(inv.total || 0), 0);
      return json({ contact: row, invoices: withTotals, spent: Math.round(spent * 100) / 100 });
    },
  },
  {
    // A customer's own invoice history. The list button opens this, and it is a
    // GET so the modal can read it without creating anything: the same numbers
    // the invoice list shows, matched by contact id and never by a copied name.
    method: "GET",
    path: "/api/contacts/:id",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      const [row] = await all(env, `SELECT c.*, m.name AS company_name, u.name AS owner_name FROM contacts c
        LEFT JOIN companies m ON m.id = c.company_id LEFT JOIN users u ON u.id = c.owner_id WHERE c.id = ?`, [params.id]);
      if (!row) return fail("not_found", 404);
      const invoices = await all<any>(env, `SELECT i.id, i.number, i.issue_date, i.status, i.currency,
            COALESCE(i.discount, 0) AS discount, COALESCE(i.tax_rate, 0) AS tax_rate,
            COALESCE((SELECT SUM(qty * unit_price) FROM invoice_items WHERE invoice_id = i.id), 0) AS subtotal,
            COALESCE((SELECT SUM(amount) FROM invoice_payments p WHERE p.invoice_id = i.id), 0) AS payments_sum
          FROM invoices i WHERE i.contact_id = ? AND i.deleted_at IS NULL
          ORDER BY i.issue_date DESC, i.created_at DESC LIMIT 500`, [params.id]);
      const withTotals = invoices.map((inv) => {
        const subtotal = Number(inv.subtotal) || 0;
        const discount = Number(inv.discount) || 0;
        const tax = ((subtotal - discount) * (Number(inv.tax_rate) || 0)) / 100;
        const total = Math.round((subtotal - discount + tax) * 100) / 100;
        // Money actually collected: the dated payments, or the whole total for an
        // invoice settled before payments were recorded.
        const sum = Number(inv.payments_sum) || 0;
        const paid = sum > 0 ? sum : String(inv.status) === "paid" ? total : 0;
        return { ...inv, subtotal, total, paid, due: Math.max(0, Math.round((total - paid) * 100) / 100) };
      });
      const spent = withTotals.reduce((sum, inv) => sum + Number(inv.paid || 0), 0);
      return json({ contact: row, invoices: withTotals, spent: Math.round(spent * 100) / 100 });
    },
  },
  {
    method: "PATCH",
    path: "/api/contacts/:id",
    handler: async ({ env, user, body, params }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "edit_records"))) return fail("forbidden", 403);
      // The company field on the edit form sends a name, not an id: resolve it
      // the same way create does so editing it actually sticks.
      if (body && body.company_name !== undefined && (body.company_id === undefined || body.company_id === null)) {
        const cname = String(body.company_name || "").trim();
        if (!cname) body.company_id = null;
        else {
          const existing = await one<any>(env, "SELECT id FROM companies WHERE lower(name) = lower(?)", [cname]);
          if (existing) body.company_id = existing.id;
          else {
            const cid = uid("cmp");
            await exec(env, "INSERT INTO companies (id,name,industry,city,country,owner_id,created_at,is_demo) VALUES (?,?,?,?,?,?,?,0)", [
              cid, cname, "", "", "Egypt", user.id, nowIso(),
            ]);
            body.company_id = cid;
          }
        }
      }
      const allowed = ["name", "name_ar", "title", "title_ar", "company_id", "email", "phone", "relationship", "owner_id", "source", "tags", "notes"];
      const fields: string[] = [];
      const values: unknown[] = [];
      for (const key of allowed) if (body?.[key] !== undefined) { fields.push(`${key} = ?`); values.push(body[key]); }
      if (!fields.length) return fail("nothing_to_update");
      fields.push("updated_at = ?"); values.push(nowIso());
      values.push(params.id);
      await exec(env, `UPDATE contacts SET ${fields.join(", ")} WHERE id = ?`, values);
      const [row] = await all(env, `SELECT c.*, m.name AS company_name, u.name AS owner_name FROM contacts c
        LEFT JOIN companies m ON m.id = c.company_id LEFT JOIN users u ON u.id = c.owner_id WHERE c.id = ?`, [params.id]);
      return json({ contact: row });
    },
  },
  {
    method: "DELETE",
    path: "/api/contacts/:id",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "delete_records"))) return fail("forbidden", 403);
      const row = await one<any>(env, "SELECT name FROM contacts WHERE id = ?", [params.id]);
      await run(env, [
        { sql: "UPDATE deals SET contact_id = NULL WHERE contact_id = ?", params: [params.id] },
        { sql: "UPDATE tasks SET contact_id = NULL WHERE contact_id = ?", params: [params.id] },
        { sql: "UPDATE conversations SET deleted_at = ? WHERE contact_id = ?", params: [nowIso(), params.id] },
        { sql: "UPDATE contacts SET deleted_at = ?, deleted_by = ? WHERE id = ?", params: [nowIso(), user.id, params.id] },
      ]);
      await logActivity(env, user.id, "contact", `deleted contact ${row?.name ?? ""}`, "contact", params.id);
      return json({ ok: true });
    },
  },
  {
    method: "POST",
    path: "/api/contacts/import",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "edit_records"))) return fail("forbidden", 403);
      const rows: any[] = Array.isArray(body?.rows) ? body.rows : [];
      if (!rows.length) return fail("no_rows");
      const statements: Stmt[] = [];
      let created = 0;
      for (const r of rows.slice(0, 500)) {
        const name = String(r.name || "").trim();
        if (!name) continue;
        const id = uid("con");
        statements.push({
          sql: `INSERT INTO contacts (id,name,title,company_id,email,phone,relationship,owner_id,source,tags,notes,last_activity_at,created_at,updated_at,is_demo)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)`,
          params: [id, name, r.title || "", null, r.email || "", r.phone || "", r.relationship || "prospect",
            r.owner_id || user.id, "Import", "", r.company_name ? `Company: ${r.company_name}` : "", nowIso(), nowIso(), nowIso()],
        });
        created++;
      }
      if (statements.length) await run(env, statements);
      await logActivity(env, user.id, "contact", `imported ${created} contacts`, "contact", "");
      return json({ created });
    },
  },
  // ── companies ────────────────────────────────────────────────────────────
  {
    method: "GET",
    path: "/api/companies",
    handler: async ({ env, user, query }) => {
      requireUser({ env, user } as Ctx);
      const q = (query.get("q") || "").trim();
      const params: unknown[] = [];
      let clause = "c.deleted_at IS NULL";
      if (q) { clause = "(c.name LIKE ? OR c.industry LIKE ? OR c.city LIKE ?) AND c.deleted_at IS NULL"; params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
      const rows = await all(env, `SELECT c.*, u.name AS owner_name, u.hue AS owner_hue,
          (SELECT COUNT(*) FROM contacts x WHERE x.company_id = c.id) AS contact_count,
          (SELECT COALESCE(SUM(d.value),0) FROM deals d WHERE d.company_id = c.id AND d.stage_id NOT IN ('won','lost')) AS pipeline_value
        FROM companies c LEFT JOIN users u ON u.id = c.owner_id WHERE ${clause} ORDER BY c.name LIMIT 100`, params);
      return json({ rows });
    },
  },
  {
    method: "POST",
    path: "/api/companies",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "edit_records"))) return fail("forbidden", 403);
      if (!String(body?.name || "").trim()) return fail("name_required");
      const id = uid("cmp");
      await exec(env, `INSERT INTO companies (id,name,name_ar,industry,size,city,country,domain,phone,owner_id,notes,created_at,is_demo)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0)`, [
        id, body.name, body.name_ar || "", body.industry || "", body.size || "", body.city || "", body.country || "Egypt",
        body.domain || "", body.phone || "", body.owner_id || user.id, body.notes || "", nowIso(),
      ]);
      await logActivity(env, user.id, "company", `added company ${body.name}`, "company", id);
      return json({ id });
    },
  },
  {
    method: "PATCH",
    path: "/api/companies/:id",
    handler: async ({ env, user, body, params }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "edit_records"))) return fail("forbidden", 403);
      const allowed = ["name", "name_ar", "industry", "size", "city", "country", "domain", "phone", "owner_id", "notes"];
      const fields: string[] = [];
      const values: unknown[] = [];
      for (const key of allowed) if (body?.[key] !== undefined) { fields.push(`${key} = ?`); values.push(body[key]); }
      if (!fields.length) return fail("nothing_to_update");
      values.push(params.id);
      await exec(env, `UPDATE companies SET ${fields.join(", ")} WHERE id = ?`, values);
      return json({ ok: true });
    },
  },
  {
    method: "DELETE",
    path: "/api/companies/:id",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "delete_records"))) return fail("forbidden", 403);
      await run(env, [
        { sql: "UPDATE contacts SET company_id = NULL WHERE company_id = ?", params: [params.id] },
        { sql: "UPDATE deals SET company_id = NULL WHERE company_id = ?", params: [params.id] },
        { sql: "UPDATE companies SET deleted_at = ?, deleted_by = ? WHERE id = ?", params: [nowIso(), user.id, params.id] },
      ]);
      return json({ ok: true });
    },
  },
  // ── leads ────────────────────────────────────────────────────────────────
  {
    method: "GET",
    path: "/api/leads",
    handler: async ({ env, user, query }) => {
      requireUser({ env, user } as Ctx);
      const status = query.get("status") || "";
      const params: unknown[] = [];
      let clause = "l.deleted_at IS NULL";
      if (status) { clause = "l.status = ? AND l.deleted_at IS NULL"; params.push(status); }
      const [rows, counts] = await Promise.all([
        all(env, `SELECT l.*, u.name AS owner_name, u.hue AS owner_hue FROM leads l
                  LEFT JOIN users u ON u.id = l.owner_id WHERE ${clause} ORDER BY l.created_at DESC`, params),
        one<any>(env, `SELECT COUNT(*) AS total,
            SUM(CASE WHEN status = 'new' THEN 1 ELSE 0 END) AS new_count,
            SUM(CASE WHEN status = 'contacted' THEN 1 ELSE 0 END) AS contacted,
            SUM(CASE WHEN status = 'qualified' THEN 1 ELSE 0 END) AS qualified,
            SUM(CASE WHEN status = 'unqualified' THEN 1 ELSE 0 END) AS unqualified,
            SUM(CASE WHEN status = 'converted' THEN 1 ELSE 0 END) AS converted FROM leads`),
      ]);
      return json({ rows, counts });
    },
  },
  {
    method: "POST",
    path: "/api/leads",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "edit_records"))) return fail("forbidden", 403);
      if (!String(body?.name || "").trim()) return fail("name_required");
      const id = uid("led");
      await exec(env, `INSERT INTO leads (id,name,company_name,email,phone,source,status,score,owner_id,notes,created_at,is_demo)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,0)`, [
        id, body.name, body.company_name || "", body.email || "", body.phone || "", body.source || "Manual",
        body.status || "new", Number(body.score ?? 50), body.owner_id || user.id, body.notes || "", nowIso(),
      ]);
      await logActivity(env, user.id, "lead", `created lead ${body.name}`, "lead", id);
      return json({ id });
    },
  },
  {
    method: "PATCH",
    path: "/api/leads/:id",
    handler: async ({ env, user, body, params }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "edit_records"))) return fail("forbidden", 403);
      const allowed = ["name", "company_name", "email", "phone", "source", "status", "score", "owner_id", "notes"];
      const fields: string[] = [];
      const values: unknown[] = [];
      for (const key of allowed) if (body?.[key] !== undefined) { fields.push(`${key} = ?`); values.push(body[key]); }
      if (!fields.length) return fail("nothing_to_update");
      values.push(params.id);
      await exec(env, `UPDATE leads SET ${fields.join(", ")} WHERE id = ?`, values);
      return json({ ok: true });
    },
  },
  {
    method: "DELETE",
    path: "/api/leads/:id",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "delete_records"))) return fail("forbidden", 403);
      await exec(env, "UPDATE leads SET deleted_at = ?, deleted_by = ? WHERE id = ?", [nowIso(), user.id, params.id]);
      return json({ ok: true });
    },
  },
  {
    method: "POST",
    path: "/api/leads/:id/convert",
    handler: async ({ env, user, params, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "edit_records"))) return fail("forbidden", 403);
      const lead = await one<any>(env, "SELECT * FROM leads WHERE id = ?", [params.id]);
      if (!lead) return fail("not_found", 404);
      const companyName = String(body?.company_name || lead.company_name || "").trim();
      let companyId: string | null = null;
      const statements: Stmt[] = [];
      if (companyName) {
        const existing = await one<any>(env, "SELECT id FROM companies WHERE lower(name) = lower(?)", [companyName]);
        companyId = existing?.id ?? uid("cmp");
        if (!existing) {
          statements.push({
            sql: "INSERT INTO companies (id,name,owner_id,country,created_at,is_demo) VALUES (?,?,?,?,?,0)",
            params: [companyId, companyName, lead.owner_id || user.id, "Egypt", nowIso()],
          });
        }
      }
      const contactId = uid("con");
      statements.push(
        {
          sql: `INSERT INTO contacts (id,name,title,company_id,email,phone,relationship,owner_id,source,tags,notes,last_activity_at,created_at,updated_at,is_demo)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)`,
          params: [contactId, lead.name, "", companyId, lead.email, lead.phone, "prospect", lead.owner_id || user.id,
            lead.source || "Lead", "", lead.notes || "", nowIso(), nowIso(), nowIso()],
        });
      statements.push({ sql: "UPDATE leads SET status = 'converted' WHERE id = ?", params: [params.id] });
      if (body?.create_deal) {
        statements.push({
          sql: `INSERT INTO deals (id,title,company_id,contact_id,stage_id,value,currency,owner_id,expected_close,position,notes,created_at,updated_at,is_demo)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,0)`,
          params: [uid("deal"), body.deal_title || `${companyName || lead.name} — new deal`, companyId, contactId, "new",
            Number(body.deal_value ?? 0), "EGP", lead.owner_id || user.id, new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10),
            0, "", nowIso(), nowIso()],
        });
      }
      await run(env, statements);
      await logActivity(env, user.id, "lead", `converted lead ${lead.name} to a contact`, "contact", contactId);
      return json({ contact_id: contactId, company_id: companyId });
    },
  },
  // ── deals / pipeline ─────────────────────────────────────────────────────
  {
    method: "GET",
    path: "/api/deals",
    handler: async ({ env, user, query }) => {
      requireUser({ env, user } as Ctx);
      const owner = query.get("owner") || "";
      const params: unknown[] = [];
      let clause = "d.deleted_at IS NULL";
      if (owner) { clause = "d.owner_id = ? AND d.deleted_at IS NULL"; params.push(owner); }
      const rows = await all(env, `SELECT d.*, m.name AS company_name, m.name_ar AS company_name_ar, c.name AS contact_name,
          u.name AS owner_name, u.hue AS owner_hue
        FROM deals d LEFT JOIN companies m ON m.id = d.company_id LEFT JOIN contacts c ON c.id = d.contact_id
        LEFT JOIN users u ON u.id = d.owner_id WHERE ${clause} ORDER BY d.position, d.created_at DESC`, params);
      return json({ rows });
    },
  },
  {
    method: "POST",
    path: "/api/deals",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "edit_records"))) return fail("forbidden", 403);
      if (!String(body?.title || "").trim()) return fail("title_required");
      const id = uid("deal");
      const pos = await one<{ n: number }>(env, "SELECT COALESCE(MAX(position),0)+1 AS n FROM deals WHERE stage_id = ?", [body?.stage_id || "new"]);
      await exec(env, `INSERT INTO deals (id,title,company_id,contact_id,stage_id,value,currency,owner_id,expected_close,position,notes,created_at,updated_at,is_demo)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,0)`, [
        id, body.title, body.company_id || null, body.contact_id || null, body.stage_id || "new",
        Number(body.value ?? 0), body.currency || "EGP", body.owner_id || user.id, body.expected_close || null,
        pos?.n ?? 0, body.notes || "", nowIso(), nowIso(),
      ]);
      await logActivity(env, user.id, "deal", `created deal ${body.title}`, "deal", id);
      return json({ id });
    },
  },
  {
    method: "PATCH",
    path: "/api/deals/:id",
    handler: async ({ env, user, body, params }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "edit_records"))) return fail("forbidden", 403);
      const deal = await one<any>(env, "SELECT * FROM deals WHERE id = ?", [params.id]);
      if (!deal) return fail("not_found", 404);
      const allowed = ["title", "company_id", "contact_id", "stage_id", "value", "currency", "owner_id", "expected_close", "position", "notes"];
      const fields: string[] = [];
      const values: unknown[] = [];
      for (const key of allowed) if (body?.[key] !== undefined) { fields.push(`${key} = ?`); values.push(body[key]); }
      if (!fields.length) return fail("nothing_to_update");
      fields.push("updated_at = ?"); values.push(nowIso());
      if (body?.stage_id === "won") { fields.push("won_at = ?"); values.push(nowIso()); }
      values.push(params.id);
      await exec(env, `UPDATE deals SET ${fields.join(", ")} WHERE id = ?`, values);
      if (body?.stage_id && body.stage_id !== deal.stage_id) {
        const stage = await one<any>(env, "SELECT name_en FROM stages WHERE key = ?", [body.stage_id]);
        await logActivity(env, user.id, "deal", `moved ${deal.title} to ${stage?.name_en ?? body.stage_id}`, "deal", params.id);
      }
      return json({ ok: true });
    },
  },
  {
    method: "DELETE",
    path: "/api/deals/:id",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "delete_records"))) return fail("forbidden", 403);
      await exec(env, "UPDATE deals SET deleted_at = ?, deleted_by = ? WHERE id = ?", [nowIso(), user.id, params.id]);
      return json({ ok: true });
    },
  },
  // ── demo data ────────────────────────────────────────────────────────────
  {
    method: "POST",
    path: "/api/demo/seed",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_settings"))) return fail("forbidden", 403);
      const existing = await one<{ n: number }>(env, "SELECT COUNT(*) AS n FROM contacts WHERE is_demo = 1");
      if ((existing?.n ?? 0) > 0) return fail("demo_already_loaded", 409);
      const demoHash = await hashPassword("NexoraDemo1");
      await run(env, buildSeed(user.id, demoHash));
      return json({ ok: true });
    },
  },
  {
    method: "POST",
    path: "/api/demo/reset",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_settings"))) return fail("forbidden", 403);
      // One click for the owner after visitors have poked at the public demo:
      // wipe the synthetic rows and put a fresh set back.
      const demoHash = await hashPassword("NexoraDemo1");
      await run(env, clearSeed());
      await run(env, buildSeed(user.id, demoHash));
      return json({ ok: true });
    },
  },
  {
    method: "DELETE",
    path: "/api/demo",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_settings"))) return fail("forbidden", 403);
      await run(env, clearSeed());
      return json({ ok: true });
    },
  },
];
