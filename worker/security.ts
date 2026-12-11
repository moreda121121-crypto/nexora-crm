// NEXORA CRM — security primitives: rate limiting, CSRF, request validation,
// webhook signature verification and token helpers.
import type { Env } from "./db";
import { exec, one } from "./api";

export const CSRF_COOKIE = "nx_csrf";
export const CSRF_HEADER = "x-nexora-csrf";

export function randomToken(bytes = 32) {
  return [...crypto.getRandomValues(new Uint8Array(bytes))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function csrfCookie(value: string) {
  // Readable by the app (double-submit pattern); not the session cookie.
  return `${CSRF_COOKIE}=${value}; Path=/; Secure; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}`;
}

export function readCookie(req: Request, name: string): string | null {
  const raw = req.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

export function clientIp(req: Request): string {
  return req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
}

type LimitResult = { allowed: boolean; retry_after: number; remaining: number };

/**
 * Fixed-window limiter backed by the workspace database. A key that trips the
 * limit is blocked for `blockSeconds`; the caller gets retry_after in seconds.
 */
export async function rateLimit(
  env: Env,
  key: string,
  limit: number,
  windowSeconds: number,
  blockSeconds = 0
): Promise<LimitResult> {
  const now = Date.now();
  const row = await one<any>(env, "SELECT * FROM rate_limits WHERE key = ?", [key]);
  if (row?.blocked_until && new Date(row.blocked_until).getTime() > now) {
    return { allowed: false, retry_after: Math.ceil((new Date(row.blocked_until).getTime() - now) / 1000), remaining: 0 };
  }
  const windowStart = row ? new Date(row.window_start).getTime() : 0;
  const fresh = !row || now - windowStart > windowSeconds * 1000;
  const count = fresh ? 1 : Number(row.count) + 1;
  const start = fresh ? new Date(now).toISOString() : row.window_start;
  let blockedUntil: string | null = null;
  if (count > limit && blockSeconds > 0) {
    blockedUntil = new Date(now + blockSeconds * 1000).toISOString();
  }
  await exec(
    env,
    `INSERT INTO rate_limits (key, count, window_start, blocked_until) VALUES (?,?,?,?)
     ON CONFLICT(key) DO UPDATE SET count = excluded.count, window_start = excluded.window_start, blocked_until = excluded.blocked_until`,
    [key, count, start, blockedUntil]
  );
  if (blockedUntil) return { allowed: false, retry_after: blockSeconds, remaining: 0 };
  return { allowed: count <= limit, retry_after: 0, remaining: Math.max(0, limit - count) };
}

export async function clearRateLimit(env: Env, key: string) {
  try {
    await exec(env, "DELETE FROM rate_limits WHERE key = ?", [key]);
  } catch {
    /* best effort */
  }
}

// ── validation ─────────────────────────────────────────────────────────────
export const LIMITS = {
  name: 120,
  email: 180,
  phone: 40,
  shortText: 200,
  longText: 4000,
  url: 500,
  filename: 180,
};

export function text(value: unknown, max = LIMITS.shortText): string {
  return String(value ?? "").trim().slice(0, max);
}

export function email(value: unknown): string | null {
  const v = text(value, LIMITS.email).toLowerCase();
  if (!v) return null;
  const ok = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
  return ok ? v : null;
}

export function number(value: unknown, fallback = 0, min = -1e12, max = 1e12): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  const v = String(value ?? "").toLowerCase() as T;
  return allowed.includes(v) ? v : fallback;
}

// One number however it is typed. The country code (20), a leading 0, spaces,
// dashes and a + all disappear, so 01129430899, 1129430899, +201129430899 and
// "0112 943 0899" are the same person. Both the stored value and the typed value
// go through this before they are compared or checked for a duplicate.
export function normPhone(value: unknown): string {
  let d = String(value ?? "").replace(/[^0-9]/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.length >= 11 && d.startsWith("20")) d = d.slice(2);
  return d.replace(/^0+/, "");
}

export function passwordProblem(password: string): string | null {
  if (password.length < 10) return "password_too_short";
  if (!/[a-zA-Z]/.test(password)) return "password_needs_letter";
  if (!/[0-9]/.test(password)) return "password_needs_digit";
  if (/^(password|123456|qwerty|nexora|admin)/i.test(password)) return "password_too_common";
  return null;
}

// ── Meta webhook signature ─────────────────────────────────────────────────
export async function verifyMetaSignature(secret: string, rawBody: string, header: string | null): Promise<boolean> {
  if (!header) return false;
  const expectedPrefix = "sha256=";
  if (!header.startsWith(expectedPrefix)) return false;
  const provided = header.slice(expectedPrefix.length).toLowerCase();
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody));
  const hex = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (hex.length !== provided.length) return false;
  let diff = 0;
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ provided.charCodeAt(i);
  return diff === 0;
}

// ── upload safety ──────────────────────────────────────────────────────────
export const ALLOWED_MIME = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "text/plain",
  "text/csv",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/zip",
];

export function safeFilename(name: string): string {
  return text(name, LIMITS.filename).replace(/[^\w.\- ()\u0600-\u06FF]/g, "_") || "file";
}

export function uploadProblem(mime: string, size: number, max = 1_200_000): string | null {
  if (size <= 0) return "empty_file";
  if (size > max) return "file_too_large";
  if (!ALLOWED_MIME.includes(mime)) return "file_type_not_allowed";
  return null;
}
