// NEXORA CRM — provider adapters (email, messaging), calendar feeds, CSV, notifications.
import type { Env, Stmt } from "./db";
import { all, exec, getSettings, nowIso, uid } from "./api";

export type EmailResult = { ok: boolean; id?: string; reason?: string };

export function publicToken(prefix = "tok") {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "")}`;
}

// ── notifications & audit ───────────────────────────────────────────────────
export async function notify(
  env: Env,
  userIds: string[] | null,
  kind: string,
  title: string,
  body = "",
  link = ""
): Promise<void> {
  let targets = userIds;
  if (!targets) {
    const rows = await all<{ id: string }>(env, "SELECT id FROM users WHERE status = 'active'");
    targets = rows.map((r) => r.id);
  }
  const list = targets.filter(Boolean);
  if (!list.length) return;
  const statements: Stmt[] = list.map((id) => ({
    sql: "INSERT INTO notifications (id,user_id,kind,title,body,link,read,created_at,is_demo) VALUES (?,?,?,?,?,?,0,?,0)",
    params: [uid("ntf"), id, kind, title, body, link, nowIso()],
  }));
  for (const stmt of statements) {
    try {
      await exec(env, stmt.sql, stmt.params as unknown[]);
    } catch {
      /* notification is best-effort */
    }
  }
}

export async function audit(
  env: Env,
  actorId: string | null,
  action: string,
  entityType: string,
  entityId: string,
  summary: string
): Promise<void> {
  try {
    await exec(
      env,
      "INSERT INTO audit (id,actor_id,action,entity_type,entity_id,summary,created_at) VALUES (?,?,?,?,?,?,?)",
      [uid("aud"), actorId, action, entityType, entityId, summary, nowIso()]
    );
  } catch {
    /* audit is best-effort */
  }
}

// ── email provider adapter ─────────────────────────────────────────────────
export async function emailStatus(env: Env) {
  const s = await getSettings(env);
  const provider = (s.email_provider || "none").toLowerCase();
  const key = s.email_api_key || "";
  const from = s.email_from || "";
  return {
    provider,
    configured: provider !== "none" && !!key && !!from,
    from,
    from_name: s.email_from_name || "NEXORA CRM",
    has_key: !!key,
    key_hint: key ? `${key.slice(0, 4)}…${key.slice(-4)}` : "",
  };
}

export async function sendEmail(
  env: Env,
  msg: { to: string; subject: string; text: string; html?: string; replyTo?: string }
): Promise<EmailResult> {
  const s = await getSettings(env);
  const provider = (s.email_provider || "none").toLowerCase();
  const key = s.email_api_key || "";
  const from = s.email_from || "";
  if (provider === "none" || !key || !from) return { ok: false, reason: "email_not_configured" };
  const fromHeader = s.email_from_name ? `${s.email_from_name} <${from}>` : from;
  try {
    if (provider === "resend") {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({
          from: fromHeader,
          to: [msg.to],
          subject: msg.subject,
          text: msg.text,
          html: msg.html || undefined,
          reply_to: msg.replyTo || undefined,
        }),
      });
      const data: any = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, reason: data?.message || `http_${res.status}` };
      return { ok: true, id: data?.id };
    }
    if (provider === "postmark") {
      const res = await fetch("https://api.postmarkapp.com/email", {
        method: "POST",
        headers: { "x-postmark-server-token": key, "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          From: fromHeader,
          To: msg.to,
          Subject: msg.subject,
          TextBody: msg.text,
          HtmlBody: msg.html || undefined,
          ReplyTo: msg.replyTo || undefined,
          MessageStream: "outbound",
        }),
      });
      const data: any = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, reason: data?.Message || `http_${res.status}` };
      return { ok: true, id: data?.MessageID };
    }
    return { ok: false, reason: "unsupported_provider" };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : "network_error" };
  }
}

// ── messaging providers (Meta: WhatsApp Cloud API, Messenger, Instagram) ────
export async function metaStatus(env: Env) {
  const s = await getSettings(env);
  return {
    app_id: s.meta_app_id || "",
    has_app_secret: !!s.meta_app_secret,
    verify_token: s.meta_verify_token || "",
    whatsapp: { has_token: !!s.meta_wa_token, phone_id: s.meta_wa_phone_id || "" },
    instagram: { has_token: !!s.meta_ig_token, ig_id: s.meta_ig_id || "" },
    facebook: { has_token: !!s.meta_page_token, page_id: s.meta_page_id || "" },
    webhook_path: "/api/webhooks/meta",
    configured: !!(s.meta_verify_token && (s.meta_wa_token || s.meta_page_token || s.meta_ig_token)),
  };
}

export async function metaSend(
  env: Env,
  kind: string,
  to: string,
  text: string
): Promise<{ ok: boolean; id?: string; reason?: string }> {
  const s = await getSettings(env);
  const version = s.meta_api_version || "v21.0";
  try {
    if (kind === "whatsapp") {
      const token = s.meta_wa_token;
      const phoneId = s.meta_wa_phone_id;
      if (!token || !phoneId) return { ok: false, reason: "whatsapp_not_configured" };
      const res = await fetch(`https://graph.facebook.com/${version}/${phoneId}/messages`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: to.replace(/[^\d+]/g, ""),
          type: "text",
          text: { preview_url: false, body: text },
        }),
      });
      const data: any = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, reason: data?.error?.message || `http_${res.status}` };
      return { ok: true, id: data?.messages?.[0]?.id };
    }
    const token = kind === "instagram" ? s.meta_ig_token : s.meta_page_token;
    const pageId = kind === "instagram" ? s.meta_ig_id : s.meta_page_id;
    if (!token || !pageId) return { ok: false, reason: `${kind}_not_configured` };
    const res = await fetch(`https://graph.facebook.com/${version}/${pageId}/messages`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ recipient: { id: to }, messaging_type: "RESPONSE", message: { text } }),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, reason: data?.error?.message || `http_${res.status}` };
    return { ok: true, id: data?.message_id };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : "network_error" };
  }
}

// ── calendar (.ics) ────────────────────────────────────────────────────────
const icsDate = (iso: string) => {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
};

const icsEscape = (text: string) =>
  String(text || "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");

export function buildIcs(
  events: any[],
  opts: { name: string; timezone?: string; host?: string } = { name: "NEXORA CRM" }
): string {
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//NEXORA//CRM Calendar//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${icsEscape(opts.name)}`,
  ];
  if (opts.timezone) lines.push(`X-WR-TIMEZONE:${opts.timezone}`);
  for (const ev of events) {
    const start = icsDate(ev.start_at);
    if (!start) continue;
    const end = icsDate(ev.end_at || ev.start_at) || start;
    lines.push(
      "BEGIN:VEVENT",
      `UID:${ev.id}@${opts.host || "nexora-crm"}`,
      `DTSTAMP:${icsDate(nowIso())}`,
      `DTSTART:${start}`,
      `DTEND:${end}`,
      `SUMMARY:${icsEscape(ev.title)}`
    );
    if (ev.location) lines.push(`LOCATION:${icsEscape(ev.location)}`);
    const description = [ev.notes, ev.contact_name ? `Contact: ${ev.contact_name}` : ""].filter(Boolean).join("\n");
    if (description) lines.push(`DESCRIPTION:${icsEscape(description)}`);
    lines.push("STATUS:CONFIRMED", "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}

// ── CSV ────────────────────────────────────────────────────────────────────
export function toCsv(rows: Record<string, unknown>[], columns?: string[]): string {
  const cols = columns ?? (rows.length ? Object.keys(rows[0]) : []);
  const cell = (v: unknown) => {
    if (v === null || v === undefined) return "";
    const s = String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const out = [cols.join(",")];
  for (const row of rows) out.push(cols.map((c) => cell(row[c])).join(","));
  return "\ufeff" + out.join("\r\n");
}
