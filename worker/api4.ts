// NEXORA CRM — account security: TOTP two-factor, recovery codes and the
// active-session list with "sign out everywhere".
import type { Env } from "./db";
import {
  all, cookiePath, exec, fail, hashPassword, json, nowIso, one, requireUser, run, sessionCookie,
  verifyPassword, type Ctx, type Route,
} from "./api";
import { clearRateLimit, clientIp, randomToken, rateLimit, readCookie } from "./security";
import { audit } from "./integrations";
import { newRecoveryCodes, newTotpSecret, otpauthUrl, verifyTotp } from "./totp";

import { sessionName } from "./api";
const SESSION_COOKIE = "nexora_session";

async function tokenId(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest)).slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function codesMatch(stored: string | null, code: string): Promise<{ ok: boolean; remaining: string[] }> {
  const list: string[] = stored ? JSON.parse(stored) : [];
  const clean = String(code || "").trim().toLowerCase();
  for (let i = 0; i < list.length; i++) {
    if (await verifyPassword(clean, list[i])) {
      const remaining = list.slice(0, i).concat(list.slice(i + 1));
      return { ok: true, remaining };
    }
  }
  return { ok: false, remaining: list };
}

async function finishLogin(env: Env, user: any, req: Request, presented: string | null) {
  const token = randomToken(32);
  const expires = new Date(Date.now() + 30 * 864e5).toISOString();
  const statements = [];
  if (presented) statements.push({ sql: "DELETE FROM sessions WHERE token = ?", params: [presented] });
  statements.push({
    sql: "INSERT INTO sessions (token,user_id,created_at,expires_at,last_seen_at,user_agent,ip) VALUES (?,?,?,?,?,?,?)",
    params: [token, user.id, nowIso(), expires, nowIso(), (req.headers.get("user-agent") || "").slice(0, 200), clientIp(req)],
  });
  statements.push({ sql: "UPDATE users SET last_login_at = ? WHERE id = ?", params: [nowIso(), user.id] });
  await run(env, statements);
  return token;
}

export const routes4: Route[] = [
  {
    method: "POST",
    path: "/api/auth/2fa",
    handler: async ({ env, body, req }) => {
      const ip = clientIp(req);
      const ticket = String(body?.ticket || "");
      const code = String(body?.code || "");
      const limit = await rateLimit(env, `2fa:${ip}:${ticket.slice(0, 12)}`, 8, 600, 900);
      if (!limit.allowed) return json({ error: "too_many_attempts", retry_after: limit.retry_after }, 429);
      const row = await one<any>(env, "SELECT * FROM login_tickets WHERE token = ?", [ticket]);
      if (!row || new Date(row.expires_at).getTime() < Date.now()) return fail("ticket_expired", 401);
      const user = await one<any>(env, "SELECT * FROM users WHERE id = ?", [row.user_id]);
      if (!user) return fail("ticket_expired", 401);
      let ok = await verifyTotp(user.totp_secret || "", code);
      let remaining: string[] | null = null;
      if (!ok) {
        const recovery = await codesMatch(user.recovery_codes, code);
        if (recovery.ok) { ok = true; remaining = recovery.remaining; }
      }
      if (!ok) {
        await exec(env, "UPDATE login_tickets SET attempts = attempts + 1 WHERE token = ?", [ticket]);
        return fail("invalid_code", 401);
      }
      await exec(env, "DELETE FROM login_tickets WHERE token = ?", [ticket]);
      if (remaining) {
        await exec(env, "UPDATE users SET recovery_codes = ? WHERE id = ?", [JSON.stringify(remaining), user.id]);
      }
      await clearRateLimit(env, `2fa:${ip}:${ticket.slice(0, 12)}`);
      const token = await finishLogin(env, user, req, readCookie(req, sessionName(env)));
      return json({ ok: true, recovery_used: !!remaining }, 200, { "set-cookie": sessionCookie(token, undefined, cookiePath(env), sessionName(env)) });
    },
  },
  {
    method: "GET",
    path: "/api/2fa",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      const row = await one<any>(env, "SELECT totp_enabled, recovery_codes FROM users WHERE id = ?", [user.id]);
      const codes: string[] = row?.recovery_codes ? JSON.parse(row.recovery_codes) : [];
      const settings = await one<any>(env, "SELECT value FROM settings WHERE key = 'virustotal_key'");
      return json({
        enabled: Number(row?.totp_enabled) === 1,
        recovery_codes_left: codes.length,
        scan_enabled: !!(settings?.value || "").trim(),
      });
    },
  },
  {
    method: "POST",
    path: "/api/2fa/start",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      const secret = newTotpSecret();
      await exec(env, "UPDATE users SET totp_secret = ?, totp_enabled = 0, totp_confirmed_at = NULL WHERE id = ?", [secret, user.id]);
      return json({ secret, otpauth: otpauthUrl(secret, user.email) });
    },
  },
  {
    method: "POST",
    path: "/api/2fa/enable",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      const row = await one<any>(env, "SELECT totp_secret FROM users WHERE id = ?", [user.id]);
      if (!row?.totp_secret) return fail("start_first");
      if (!(await verifyTotp(row.totp_secret, String(body?.code || "")))) return fail("invalid_code");
      const codes = newRecoveryCodes();
      const hashed: string[] = [];
      for (const code of codes) hashed.push(await hashPassword(code));
      await exec(env, "UPDATE users SET totp_enabled = 1, totp_confirmed_at = ?, recovery_codes = ? WHERE id = ?", [
        nowIso(), JSON.stringify(hashed), user.id,
      ]);
      await audit(env, user.id, "security.2fa_enabled", "user", user.id, "two-factor enabled");
      return json({ ok: true, recovery_codes: codes });
    },
  },
  {
    method: "POST",
    path: "/api/2fa/disable",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      const row = await one<any>(env, "SELECT password_hash, totp_secret, totp_enabled, recovery_codes FROM users WHERE id = ?", [user.id]);
      if (!(await verifyPassword(String(body?.password || ""), row?.password_hash || null))) return fail("invalid_credentials", 401);
      const codeOk = await verifyTotp(row?.totp_secret || "", String(body?.code || ""));
      const recovery = codeOk ? { ok: false } : await codesMatch(row?.recovery_codes || null, String(body?.code || ""));
      if (!codeOk && !recovery.ok) return fail("invalid_code");
      await exec(env, "UPDATE users SET totp_enabled = 0, totp_secret = NULL, totp_confirmed_at = NULL, recovery_codes = NULL WHERE id = ?", [user.id]);
      await audit(env, user.id, "security.2fa_disabled", "user", user.id, "two-factor disabled");
      return json({ ok: true });
    },
  },
  {
    method: "GET",
    path: "/api/sessions",
    handler: async ({ env, user, req }) => {
      requireUser({ env, user } as Ctx);
      const current = readCookie(req, sessionName(env)) || "";
      const rows = await all<any>(
        env,
        "SELECT token, created_at, last_seen_at, expires_at, user_agent, ip FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY COALESCE(last_seen_at, created_at) DESC",
        [user.id, nowIso()]
      );
      const out = [];
      for (const row of rows) {
        out.push({
          id: await tokenId(row.token),
          created_at: row.created_at,
          last_seen_at: row.last_seen_at,
          expires_at: row.expires_at,
          user_agent: row.user_agent || "",
          ip: row.ip || "",
          current: row.token === current,
        });
      }
      return json({ rows: out });
    },
  },
  {
    method: "POST",
    path: "/api/sessions/revoke",
    handler: async ({ env, user, body, req }) => {
      requireUser({ env, user } as Ctx);
      const current = readCookie(req, sessionName(env)) || "";
      if (body?.all) {
        await exec(env, "DELETE FROM sessions WHERE user_id = ? AND token != ?", [user.id, current]);
        await audit(env, user.id, "security.sign_out_everywhere", "user", user.id, "all other sessions revoked");
        return json({ ok: true, revoked: "all" });
      }
      const id = String(body?.id || "");
      if (!id) return fail("id_required");
      const rows = await all<any>(env, "SELECT token FROM sessions WHERE user_id = ?", [user.id]);
      for (const row of rows) {
        if ((await tokenId(row.token)) === id) {
          await exec(env, "DELETE FROM sessions WHERE token = ?", [row.token]);
          return json({ ok: true });
        }
      }
      return fail("not_found", 404);
    },
  },
];
