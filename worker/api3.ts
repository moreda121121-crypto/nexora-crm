// NEXORA CRM — delivery & integrations API: public invoice links, CSV export,
// calendar feeds, email sending, messaging channels, attachments, notifications,
// audit log and invitations.
import type { Env, Stmt } from "./db";
import {
  all, can, exec, fail, getSettings, hashPassword, json, nowIso, one, requireUser, run, sessionCookie,
  uid, type Ctx, type Route,
} from "./api";
import { audit, buildIcs, emailStatus, metaSend, metaStatus, notify, publicToken, sendEmail, toCsv } from "./integrations";
import { ALLOWED_MIME, clientIp, passwordProblem, rateLimit, safeFilename, uploadProblem } from "./security";
import { buildBackupPayload, createBackup, pruneAudit, runMaintenance } from "./maintenance";

const invoiceTotals = (items: any[], taxRate: number, discount: number) => {
  const subtotal = items.reduce((s, i) => s + Number(i.qty || 0) * Number(i.unit_price || 0), 0);
  const tax = ((subtotal - discount) * taxRate) / 100;
  return { subtotal, tax, total: subtotal - discount + tax };
};

const MAX_ATTACHMENT = 1_200_000;

async function applyBackup(env: Env, payload: any): Promise<{ ok: boolean; error?: string }> {
  if (!payload || payload.format !== "nexora-backup") return { ok: false, error: "invalid_backup" };
  const tables = payload.tables || {};
  const incomingUsers = Array.isArray(tables.users) ? tables.users : [];
  if (!incomingUsers.some((u: any) => u && u.role === "owner")) return { ok: false, error: "backup_has_no_owner" };
  const statements: Stmt[] = [];
  for (const table of [...BACKUP_TABLES].reverse()) {
    if (!Array.isArray(tables[table])) continue;
    statements.push({ sql: `DELETE FROM ${table}` });
  }
  for (const table of BACKUP_TABLES) {
    const rows = tables[table];
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      const cols = Object.keys(row).filter((c) => COLUMN_SAFE.test(c));
      if (!cols.length) continue;
      statements.push({
        sql: `INSERT OR REPLACE INTO ${table} (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`,
        params: cols.map((c) => row[c]),
      });
    }
  }
  if (statements.length > 5000) return { ok: false, error: "backup_too_large" };
  await run(env, statements);
  if (payload.settings && typeof payload.settings === "object") {
    const settingsStatements: Stmt[] = [];
    for (const [key, value] of Object.entries(payload.settings)) {
      if (!COLUMN_SAFE.test(key)) continue;
      settingsStatements.push({
        sql: "INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)",
        params: [key, String(value ?? "")],
      });
    }
    await run(env, settingsStatements);
  }
  return { ok: true };
}




// Uploads are checked against a file-reputation service only when the owner has
// saved a key for it. With no key, nothing is scanned and the report says so.
async function scanUpload(env: Env, base64: string): Promise<"clean" | "malicious" | "unscanned" | "error"> {
  const settings = await getSettings(env);
  const key = settings.virustotal_key;
  if (!key) return "unscanned";
  try {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const hash = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
    const res = await fetch(`https://www.virustotal.com/api/v3/files/${hash}`, {
      headers: { "x-apikey": key },
    });
    if (res.status === 404) return "clean";
    if (!res.ok) return "error";
    const body: any = await res.json();
    const stats = body?.data?.attributes?.last_analysis_stats || {};
    return Number(stats.malicious || 0) > 0 ? "malicious" : "clean";
  } catch {
    return "error";
  }
}


// Soft-deletable tables, keyed by the URL segment the client uses.
const RECORD_TABLES: Record<string, string> = {
  contacts: "contacts",
  companies: "companies",
  deals: "deals",
  leads: "leads",
  tasks: "tasks",
  events: "events",
  invoices: "invoices",
  orders: "orders",
  conversations: "conversations",
  products: "products",
};

// Insert order respects foreign keys: parents first, children after.
const BACKUP_TABLES = [
  "teams", "users", "companies", "contacts", "leads", "stages", "deals", "conversations",
  "messages", "tasks", "events", "invoices", "invoice_items", "orders", "order_items",
  "attachments", "notifications", "audit", "channels", "invites", "activity",
];
const SECRET_SETTINGS = [
  "smtp_password", "resend_key", "postmark_token", "meta_app_secret", "meta_verify_token",
  "meta_page_token", "meta_wa_token", "whatsapp_token", "instagram_token", "facebook_token",
  "storefront_key", "webhook_secret",
];
const COLUMN_SAFE = /^[a-z_][a-z0-9_]*$/;

async function invoicePayload(env: Env, invoiceId: string) {
  const invoice = await one<any>(
    env,
    `SELECT v.*, c.name AS contact_name, c.name_ar AS contact_name_ar, c.email AS contact_email,
        c.phone AS contact_phone, c.title AS contact_title, m.name AS company_name, m.city AS company_city,
        m.country AS company_country, d.title AS deal_title
      FROM invoices v LEFT JOIN contacts c ON c.id = v.contact_id LEFT JOIN companies m ON m.id = c.company_id
      LEFT JOIN deals d ON d.id = v.deal_id WHERE v.id = ?`,
    [invoiceId]
  );
  if (!invoice) return null;
  const items = await all(env, "SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY position", [invoiceId]);
  const totals = invoiceTotals(items, invoice.tax_rate, invoice.discount);
  return { invoice, items, totals };
}

function csvResponse(body: string, filename: string) {
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "no-store",
    },
  });
}

function icsResponse(body: string, filename: string) {
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "content-disposition": `inline; filename="${filename}"`,
      "cache-control": "no-store",
    },
  });
}

async function ensureInvoiceToken(env: Env, id: string) {
  const row = await one<any>(env, "SELECT public_token FROM invoices WHERE id = ?", [id]);
  if (!row) return null;
  if (row.public_token) return row.public_token as string;
  const token = publicToken("inv");
  const expires = new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString();
  await exec(env, "UPDATE invoices SET public_token = ?, public_token_expires_at = ? WHERE id = ?", [token, expires, id]);
  return token;
}

async function ensureIcsToken(env: Env, userId: string) {
  const row = await one<any>(env, "SELECT ics_token FROM users WHERE id = ?", [userId]);
  if (!row) return null;
  if (row.ics_token) return row.ics_token as string;
  const token = publicToken("ics");
  await exec(env, "UPDATE users SET ics_token = ? WHERE id = ?", [token, userId]);
  return token;
}

async function findOrCreateContact(
  env: Env,
  input: { name?: string; phone?: string; email?: string; wa_id?: string; ig_id?: string; fb_id?: string; source: string }
) {
  let contact: any = null;
  if (input.wa_id) contact = await one<any>(env, "SELECT * FROM contacts WHERE wa_id = ?", [input.wa_id]);
  if (!contact && input.ig_id) contact = await one<any>(env, "SELECT * FROM contacts WHERE ig_id = ?", [input.ig_id]);
  if (!contact && input.fb_id) contact = await one<any>(env, "SELECT * FROM contacts WHERE fb_id = ?", [input.fb_id]);
  const digits = (input.phone || "").replace(/[^\d]/g, "");
  if (!contact && digits) {
    contact = await one<any>(env, "SELECT * FROM contacts WHERE replace(replace(replace(phone,' ',''),'-',''),'+','') LIKE ?", [
      `%${digits.slice(-9)}`,
    ]);
  }
  if (!contact && input.email) contact = await one<any>(env, "SELECT * FROM contacts WHERE lower(email) = ?", [input.email.toLowerCase()]);
  if (contact) {
    const sets: string[] = [
];
    const params: unknown[] = [];
    if (input.wa_id && !contact.wa_id) { sets.push("wa_id = ?"); params.push(input.wa_id); }
    if (input.ig_id && !contact.ig_id) { sets.push("ig_id = ?"); params.push(input.ig_id); }
    if (input.fb_id && !contact.fb_id) { sets.push("fb_id = ?"); params.push(input.fb_id); }
    if (sets.length) {
      params.push(contact.id);
      await exec(env, `UPDATE contacts SET ${sets.join(", ")} WHERE id = ?`, params);
    }
    return contact.id as string;
  }
  const id = uid("con");
  await exec(
    env,
    `INSERT INTO contacts (id,name,email,phone,relationship,source,tags,notes,last_activity_at,created_at,updated_at,is_demo,wa_id,ig_id,fb_id)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,0,?,?,?)`,
    [
      id, input.name || input.phone || "Unknown contact", input.email || "", input.phone || "", "prospect",
      input.source, "", "", nowIso(), nowIso(), nowIso(), input.wa_id || null, input.ig_id || null, input.fb_id || null,
    ]
  );
  return id;
}

async function ingestMessage(
  env: Env,
  input: { channel: string; contactId: string; body: string; authorName?: string; direction?: string; ref?: string }
) {
  const existing = await one<any>(
    env,
    `SELECT * FROM conversations WHERE contact_id = ? AND channel = ? ORDER BY last_message_at DESC LIMIT 1`,
    [input.contactId, input.channel]
  );
  let conversationId = existing?.id;
  if (!conversationId) {
    conversationId = uid("cnv");
    await exec(
      env,
      `INSERT INTO conversations (id,contact_id,channel,subject,status,unread,assignee_id,last_message_at,last_message_preview,created_at,is_demo,channel_ref)
       VALUES (?,?,?,?,?,0,NULL,?,?,?,0,?)`,
      [conversationId, input.contactId, input.channel, "", "open", nowIso(), input.body.slice(0, 120), nowIso(), input.ref || null]
    );
  }
  await run(env, [
    {
      sql: "INSERT INTO messages (id,conversation_id,direction,author_name,body,sent_at,is_demo) VALUES (?,?,?,?,?,?,0)",
      params: [uid("msg"), conversationId, input.direction || "in", input.authorName || "", input.body, nowIso()],
    },
    {
      sql: `UPDATE conversations SET last_message_at = ?, last_message_preview = ?,
              unread = unread + ?, status = 'open' WHERE id = ?`,
      params: [nowIso(), input.body.slice(0, 120), input.direction === "out" ? 0 : 1, conversationId],
    },
    {
      sql: "UPDATE contacts SET last_activity_at = ? WHERE id = ?",
      params: [nowIso(), input.contactId],
    },
  ]);
  return conversationId;
}

export const routes3: Route[] = [
  // ── public invoice link ──────────────────────────────────────────────────
  {
    method: "GET",
    path: "/api/public/invoice/:token",
    handler: async ({ env, params, req }) => {
      const limit = await rateLimit(env, `invoice:${clientIp(req)}`, 120, 3600);
      if (!limit.allowed) return fail("too_many_requests", 429);
      const row = await one<any>(
        env,
        "SELECT id, public_token_expires_at FROM invoices WHERE public_token = ? AND deleted_at IS NULL",
        [params.token]
      );
      if (!row) return fail("not_found", 404);
      if (row.public_token_expires_at && new Date(row.public_token_expires_at).getTime() < Date.now()) {
        return fail("link_expired", 410);
      }
      const payload = await invoicePayload(env, row.id);
      const settings = await getSettings(env);
      return json({ ...payload, settings });
    },
  },
  {
    method: "POST",
    path: "/api/invoices/:id/share",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_finance"))) return fail("forbidden", 403);
      const token = await ensureInvoiceToken(env, params.id);
      if (!token) return fail("not_found", 404);
      await audit(env, user.id, "invoice.share", "invoice", params.id, "public link created");
      return json({ token, path: `/i/${token}` });
    },
  },
  {
    method: "POST",
    path: "/api/invoices/:id/send",
    handler: async ({ env, user, params, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_finance"))) return fail("forbidden", 403);
      const payload = await invoicePayload(env, params.id);
      if (!payload) return fail("not_found", 404);
      const status = await emailStatus(env);
      const to = String(body?.to || payload.invoice.contact_email || "").trim();
      if (!to) return fail("no_recipient");
      if (!status.configured) return json({ sent: false, reason: "email_not_configured" }, 200);
      const token = await ensureInvoiceToken(env, params.id);
      const settings = await getSettings(env);
      const origin = new URL(body?.origin || "https://nexora-crm.local").origin;
      const link = `${origin}/i/${token}`;
      const total = payload.totals.total.toLocaleString("en-US", { maximumFractionDigits: 2 });
      const result = await sendEmail(env, {
        to,
        subject: `Invoice ${payload.invoice.number} from ${settings.workspace_name}`,
        text: `Hello ${payload.invoice.contact_name || ""},\n\nPlease find invoice ${payload.invoice.number} for ${payload.invoice.currency} ${total}.\nView it here: ${link}\n\nThank you,\n${settings.workspace_name}`,
        html: `<p>Hello ${payload.invoice.contact_name || ""},</p><p>Please find invoice <strong>${payload.invoice.number}</strong> for <strong>${payload.invoice.currency} ${total}</strong>.</p><p><a href="${link}">View invoice</a></p><p>Thank you,<br/>${settings.workspace_name}</p>`,
      });
      if (result.ok) {
        await exec(env, "UPDATE invoices SET status = CASE WHEN status = 'draft' THEN 'sent' ELSE status END, updated_at = ? WHERE id = ?", [nowIso(), params.id]);
        await audit(env, user.id, "invoice.send", "invoice", params.id, `emailed to ${to}`);
        await notify(env, [user.id], "invoice", payload.invoice.number, `${to}`, "/invoices");
      } else {
        await audit(env, user.id, "invoice.send.failed", "invoice", params.id, result.reason || "failed");
      }
      return json({ sent: result.ok, reason: result.reason || null, id: result.id || null, link });
    },
  },
  // ── CSV exports ──────────────────────────────────────────────────────────
  {
    method: "GET",
    path: "/api/export/contacts.csv",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      const rows = await all(env, `SELECT c.name, c.email, c.phone, c.title, c.relationship AS status,
          m.name AS company, c.source, c.tags, c.notes, c.created_at
        FROM contacts c LEFT JOIN companies m ON m.id = c.company_id ORDER BY c.created_at DESC`);
      return csvResponse(toCsv(rows), "contacts.csv");
    },
  },
  {
    method: "GET",
    path: "/api/export/deals.csv",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      const rows = await all(env, `SELECT d.title, m.name AS company, c.name AS contact, s.name_en AS stage,
          d.value, d.currency, u.name AS owner, d.expected_close, d.created_at
        FROM deals d LEFT JOIN companies m ON m.id = d.company_id LEFT JOIN contacts c ON c.id = d.contact_id
        LEFT JOIN stages s ON s.id = d.stage_id LEFT JOIN users u ON u.id = d.owner_id ORDER BY d.created_at DESC`);
      return csvResponse(toCsv(rows), "deals.csv");
    },
  },
  {
    method: "GET",
    path: "/api/export/orders.csv",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      const rows = await all(env, `SELECT o.number, o.customer_name, o.customer_email, o.customer_phone, o.city,
          o.channel, o.status, o.total, o.currency, o.created_at FROM orders o ORDER BY o.created_at DESC`);
      return csvResponse(toCsv(rows), "orders.csv");
    },
  },
  {
    method: "GET",
    path: "/api/export/invoices.csv",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      const rows = await all(env, `SELECT v.number, c.name AS contact, v.issue_date, v.due_date, v.status,
          v.currency, (SELECT COALESCE(SUM(qty * unit_price),0) FROM invoice_items i WHERE i.invoice_id = v.id) AS subtotal,
          v.tax_rate, v.discount FROM invoices v LEFT JOIN contacts c ON c.id = v.contact_id ORDER BY v.issue_date DESC`);
      return csvResponse(toCsv(rows), "invoices.csv");
    },
  },
  // ── calendar feeds ───────────────────────────────────────────────────────
  {
    method: "GET",
    path: "/api/public/ics/:token",
    handler: async ({ env, params, url }) => {
      const user = await one<any>(env, "SELECT id, name FROM users WHERE ics_token = ? AND status = 'active'", [params.token]);
      if (!user) return fail("not_found", 404);
      const settings = await getSettings(env);
      const events = await all(env, `SELECT e.*, c.name AS contact_name FROM events e
        LEFT JOIN contacts c ON c.id = e.contact_id WHERE e.owner_id = ? ORDER BY e.start_at`, [user.id]);
      const body = buildIcs(events, { name: `${settings.workspace_name} · ${user.name}`, timezone: settings.timezone, host: url.host });
      return icsResponse(body, "nexora-calendar.ics");
    },
  },
  {
    method: "GET",
    path: "/api/calendar/feed",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      const token = await ensureIcsToken(env, user.id);
      return json({ token, path: `/api/public/ics/${token}` });
    },
  },
  {
    method: "POST",
    path: "/api/calendar/feed/rotate",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      const token = publicToken("ics");
      await exec(env, "UPDATE users SET ics_token = ? WHERE id = ?", [token, user.id]);
      await audit(env, user.id, "calendar.feed.rotate", "user", user.id, "calendar feed rotated");
      return json({ token, path: `/api/public/ics/${token}` });
    },
  },
  {
    method: "GET",
    path: "/api/events/:id.ics",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      const ev = await one<any>(env, `SELECT e.*, c.name AS contact_name FROM events e
        LEFT JOIN contacts c ON c.id = e.contact_id WHERE e.id = ?`, [params.id]);
      if (!ev) return fail("not_found", 404);
      return icsResponse(buildIcs([ev], { name: ev.title }), `${ev.id}.ics`);
    },
  },
  // ── email provider settings ──────────────────────────────────────────────
  {
    method: "GET",
    path: "/api/integrations",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      const [email, meta, channels, feed] = await Promise.all([
        emailStatus(env),
        metaStatus(env),
        all(env, "SELECT * FROM channels ORDER BY created_at"),
        ensureIcsToken(env, user.id),
      ]);
      return json({ email, meta, channels, ics_token: feed });
    },
  },
  {
    method: "POST",
    path: "/api/integrations/email",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_system"))) return fail("forbidden", 403);
      const provider = String(body?.provider || "none").toLowerCase();
      if (!["none", "resend", "postmark"].includes(provider)) return fail("unsupported_provider");
      const statements: Stmt[] = [
        { sql: "INSERT OR REPLACE INTO settings (key,value) VALUES ('email_provider',?)", params: [provider] },
        { sql: "INSERT OR REPLACE INTO settings (key,value) VALUES ('email_from',?)", params: [String(body?.from || "")] },
        { sql: "INSERT OR REPLACE INTO settings (key,value) VALUES ('email_from_name',?)", params: [String(body?.from_name || "")] },
      ];
      if (body?.api_key) {
        statements.push({ sql: "INSERT OR REPLACE INTO settings (key,value) VALUES ('email_api_key',?)", params: [String(body.api_key)] });
      }
      await run(env, statements);
      await audit(env, user.id, "integrations.email.save", "settings", "email", `provider ${provider}`);
      return json(await emailStatus(env));
    },
  },
  {
    method: "POST",
    path: "/api/integrations/email/test",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_system"))) return fail("forbidden", 403);
      const to = String(body?.to || user.email || "").trim();
      if (!to) return fail("no_recipient");
      const result = await sendEmail(env, {
        to,
        subject: "NEXORA CRM test email",
        text: "This is a test message from your NEXORA CRM workspace. If you can read this, email sending is connected.",
      });
      return json(result);
    },
  },
  // ── messaging (Meta) settings ────────────────────────────────────────────
  {
    method: "POST",
    path: "/api/integrations/meta",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_system"))) return fail("forbidden", 403);
      const map: Record<string, string> = {
        meta_app_id: "app_id",
        meta_verify_token: "verify_token",
        meta_wa_phone_id: "wa_phone_id",
        meta_ig_id: "ig_id",
        meta_page_id: "page_id",
        meta_api_version: "api_version",
      };
      const secrets: Record<string, string> = {
        meta_app_secret: "app_secret",
        meta_wa_token: "wa_token",
        meta_ig_token: "ig_token",
        meta_page_token: "page_token",
      };
      const statements: Stmt[] = [];
      for (const [key, field] of Object.entries(map)) {
        if (body?.[field] !== undefined) {
          statements.push({ sql: "INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)", params: [key, String(body[field])] });
        }
      }
      for (const [key, field] of Object.entries(secrets)) {
        if (body?.[field]) {
          statements.push({ sql: "INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)", params: [key, String(body[field])] });
        }
      }
      if (statements.length) await run(env, statements);
      await audit(env, user.id, "integrations.meta.save", "settings", "meta", "messaging credentials updated");
      return json(await metaStatus(env));
    },
  },
  {
    method: "GET",
    path: "/api/channels",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      const rows = await all(env, "SELECT * FROM channels ORDER BY created_at");
      return json({ rows });
    },
  },
  {
    method: "POST",
    path: "/api/channels",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_system"))) return fail("forbidden", 403);
      const kind = String(body?.kind || "").toLowerCase();
      if (!["whatsapp", "instagram", "facebook", "email"].includes(kind)) return fail("invalid_channel");
      const name = String(body?.name || "").trim();
      if (!name) return fail("name_required");
      const id = uid("chn");
      await exec(
        env,
        "INSERT INTO channels (id,kind,name,external_id,status,config_json,created_at,is_demo) VALUES (?,?,?,?,?,?,?,0)",
        [id, kind, name, String(body?.external_id || ""), body?.external_id ? "connected" : "pending", JSON.stringify({}), nowIso()]
      );
      await audit(env, user.id, "channel.create", "channel", id, `${kind} channel ${name}`);
      return json({ id });
    },
  },
  {
    method: "PATCH",
    path: "/api/channels/:id",
    handler: async ({ env, user, params, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_settings"))) return fail("forbidden", 403);
      const fields: string[] = [];
      const values: unknown[] = [];
      for (const key of ["name", "external_id", "status"]) {
        if (body?.[key] !== undefined) { fields.push(`${key} = ?`); values.push(body[key]); }
      }
      if (!fields.length) return fail("nothing_to_update");
      values.push(params.id);
      await exec(env, `UPDATE channels SET ${fields.join(", ")} WHERE id = ?`, values);
      return json({ ok: true });
    },
  },
  {
    method: "DELETE",
    path: "/api/channels/:id",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_settings"))) return fail("forbidden", 403);
      await exec(env, "DELETE FROM channels WHERE id = ?", [params.id]);
      return json({ ok: true });
    },
  },
  // ── Meta webhook ─────────────────────────────────────────────────────────
  {
    method: "GET",
    path: "/api/webhooks/meta",
    handler: async ({ env, query }) => {
      const settings = await getSettings(env);
      const mode = query.get("hub.mode");
      const token = query.get("hub.verify_token");
      const challenge = query.get("hub.challenge") || "";
      if (mode === "subscribe" && token && token === settings.meta_verify_token) {
        return new Response(challenge, { status: 200, headers: { "content-type": "text/plain" } });
      }
      return new Response("forbidden", { status: 403 });
    },
  },
  {
    method: "POST",
    path: "/api/webhooks/meta",
    handler: async ({ env, body, req }) => {
      const limit = await rateLimit(env, `meta-webhook:${clientIp(req)}`, 300, 60);
      if (!limit.allowed) return new Response("slow down", { status: 429 });
      const object = String(body?.object || "");
      const ingested: string[] = [];
      try {
        if (object === "whatsapp_business_account") {
          for (const entry of body?.entry || []) {
            for (const change of entry?.changes || []) {
              const value = change?.value || {};
              const profileName = value?.contacts?.[0]?.profile?.name;
              for (const msg of value?.messages || []) {
                const text = msg?.text?.body || msg?.button?.text || msg?.interactive?.button_reply?.title || "";
                if (!text) continue;
                const contactId = await findOrCreateContact(env, {
                  name: profileName, phone: msg.from, wa_id: msg.from, source: "WhatsApp",
                });
                await ingestMessage(env, {
                  channel: "whatsapp", contactId, body: text, authorName: profileName || msg.from, direction: "in", ref: msg.id,
                });
                ingested.push(`whatsapp:${msg.from}`);
              }
            }
          }
        } else if (object === "instagram") {
          for (const entry of body?.entry || []) {
            for (const m of entry?.messaging || []) {
              const text = m?.message?.text || "";
              if (!text) continue;
              const sender = String(m.sender?.id || "");
              const contactId = await findOrCreateContact(env, { name: sender, ig_id: sender, source: "Instagram" });
              await ingestMessage(env, { channel: "instagram", contactId, body: text, authorName: sender, direction: "in", ref: m.message?.mid });
              ingested.push(`instagram:${sender}`);
            }
          }
        } else if (object === "page") {
          for (const entry of body?.entry || []) {
            for (const m of entry?.messaging || []) {
              const text = m?.message?.text || "";
              if (!text) continue;
              const sender = String(m.sender?.id || "");
              const contactId = await findOrCreateContact(env, { name: sender, fb_id: sender, source: "Facebook" });
              await ingestMessage(env, { channel: "facebook", contactId, body: text, authorName: sender, direction: "in", ref: m.message?.mid });
              ingested.push(`facebook:${sender}`);
            }
          }
        }
        if (ingested.length) {
          await notify(env, null, "message", `${ingested.length}`, ingested.join(", "), "/conversations");
        }
      } catch (err) {
        await audit(env, null, "webhook.error", "webhook", "meta", err instanceof Error ? err.message : "error");
      }
      // Meta retries on non-200, so always acknowledge once the payload is stored.
      return json({ received: true, ingested: ingested.length });
    },
  },
  // ── outbound send from a conversation ────────────────────────────────────
  {
    method: "POST",
    path: "/api/conversations/:id/send",
    handler: async ({ env, user, params, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "edit_records"))) return fail("forbidden", 403);
      const text = String(body?.body || "").trim();
      if (!text) return fail("body_required");
      const conv = await one<any>(
        env,
        `SELECT v.*, c.email AS contact_email, c.phone AS contact_phone, c.wa_id AS contact_wa, c.ig_id AS contact_ig, c.fb_id AS contact_fb
         FROM conversations v LEFT JOIN contacts c ON c.id = v.contact_id WHERE v.id = ?`,
        [params.id]
      );
      if (!conv) return fail("not_found", 404);
      let delivered = false;
      let reason = "channel_not_configured";
      if (conv.channel === "email") {
        const status = await emailStatus(env);
        if (status.configured && conv.contact_email) {
          const res = await sendEmail(env, {
            to: conv.contact_email,
            subject: conv.subject || "Message from NEXORA CRM",
            text,
          });
          delivered = res.ok;
          reason = res.reason || "";
        }
      } else {
        const to =
          conv.channel === "whatsapp" ? conv.contact_wa || conv.contact_phone
            : conv.channel === "instagram" ? conv.contact_ig
              : conv.contact_fb;
        if (to) {
          const res = await metaSend(env, conv.channel, to, text);
          delivered = res.ok;
          reason = res.reason || "";
        } else {
          reason = "contact_missing_channel_id";
        }
      }
      await ingestMessage(env, {
        channel: conv.channel, contactId: conv.contact_id, body: text, authorName: user.name, direction: "out",
      });
      await audit(env, user.id, "message.send", "conversation", params.id, delivered ? "delivered" : `stored (${reason})`);
      return json({ delivered, reason: delivered ? null : reason });
    },
  },
  // ── attachments ──────────────────────────────────────────────────────────
  {
    method: "GET",
    path: "/api/attachments",
    handler: async ({ env, user, query }) => {
      requireUser({ env, user } as Ctx);
      const type = query.get("entity_type") || "";
      const id = query.get("entity_id") || "";
      const rows = await all(
        env,
        `SELECT a.id, a.entity_type, a.entity_id, a.filename, a.mime, a.size, a.created_at, u.name AS uploaded_by_name
         FROM attachments a LEFT JOIN users u ON u.id = a.uploaded_by
         WHERE a.entity_type = ? AND a.entity_id = ? AND a.deleted_at IS NULL ORDER BY a.created_at DESC`,
        [type, id]
      );
      return json({ rows });
    },
  },
  {
    method: "POST",
    path: "/api/attachments",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "edit_records"))) return fail("forbidden", 403);
      const entityType = String(body?.entity_type || "");
      const entityId = String(body?.entity_id || "");
      const filename = String(body?.filename || "").trim();
      const data = String(body?.data || "");
      if (!entityType || !entityId || !filename || !data) return fail("invalid_input");
      const size = Math.floor((data.length * 3) / 4);
      const mime = String(body?.mime || "application/octet-stream").toLowerCase();
      const problem = uploadProblem(mime, size, MAX_ATTACHMENT);
      if (problem) return fail(problem, problem === "file_too_large" ? 413 : 400);
      const verdict = await scanUpload(env, data);
      if (verdict === "malicious") return fail("file_flagged", 422);
      const id = uid("att");
      await exec(
        env,
        "INSERT INTO attachments (id,entity_type,entity_id,filename,mime,size,data,uploaded_by,created_at,is_demo) VALUES (?,?,?,?,?,?,?,?,?,0)",
        [id, entityType, entityId, safeFilename(filename), mime, size, data, user.id, nowIso()]
      );
      await audit(env, user.id, "attachment.upload", entityType, entityId, `attached ${filename}`);
      return json({ id, filename, size });
    },
  },
  {
    method: "GET",
    path: "/api/attachments/:id/file",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      const row = await one<any>(env, "SELECT * FROM attachments WHERE id = ?", [params.id]);
      if (!row) return fail("not_found", 404);
      const bytes = Uint8Array.from(atob(row.data || ""), (c) => c.charCodeAt(0));
      // Uploaded files are never rendered inline: they are forced to download
      // with their declared type, nosniff, and a sandboxing CSP of their own.
      const type = String(row.mime || "application/octet-stream").toLowerCase();
      const safeName = String(row.filename || "file").replace(/["\\\r\n]/g, "");
      return new Response(bytes, {
        status: 200,
        headers: {
          "content-type": ALLOWED_MIME.includes(type) ? type : "application/octet-stream",
          "content-disposition": `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`,
          "x-content-type-options": "nosniff",
          "content-security-policy": "default-src 'none'; sandbox",
          "cache-control": "no-store",
        },
      });
    },
  },
  {
    method: "DELETE",
    path: "/api/attachments/:id",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "edit_records"))) return fail("forbidden", 403);
      const row = await one<any>(env, "SELECT filename FROM attachments WHERE id = ?", [params.id]);
      await exec(env, "DELETE FROM attachments WHERE id = ?", [params.id]);
      await audit(env, user.id, "attachment.delete", "attachment", params.id, row?.filename || "");
      return json({ ok: true });
    },
  },
  {
    method: "DELETE",
    path: "/api/conversations/:id",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "delete_records"))) return fail("forbidden", 403);
      await exec(env, "UPDATE conversations SET deleted_at = ?, deleted_by = ? WHERE id = ?", [nowIso(), user.id, params.id]);
      await audit(env, user.id, "conversation.delete", "conversation", params.id, "conversation removed");
      return json({ ok: true });
    },
  },
  // ── notifications ────────────────────────────────────────────────────────
  {
    method: "GET",
    path: "/api/notifications",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      const rows = await all(
        env,
        "SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 40",
        [user.id]
      );
      const counts = await one<any>(
        env,
        "SELECT COUNT(*) AS total, SUM(CASE WHEN read = 0 THEN 1 ELSE 0 END) AS unread FROM notifications WHERE user_id = ?",
        [user.id]
      );
      return json({ rows, counts });
    },
  },
  {
    method: "POST",
    path: "/api/notifications/read",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      if (body?.id) {
        await exec(env, "UPDATE notifications SET read = 1 WHERE id = ? AND user_id = ?", [body.id, user.id]);
      } else {
        await exec(env, "UPDATE notifications SET read = 1 WHERE user_id = ?", [user.id]);
      }
      return json({ ok: true });
    },
  },
  {
    method: "DELETE",
    path: "/api/notifications/:id",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      await exec(env, "DELETE FROM notifications WHERE id = ? AND user_id = ?", [params.id, user.id]);
      return json({ ok: true });
    },
  },
  // ── audit log ────────────────────────────────────────────────────────────
  {
    method: "GET",
    path: "/api/audit",
    handler: async ({ env, user, query }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "view_all"))) return fail("forbidden", 403);
      const limit = Math.min(Number(query.get("limit") || 80), 200);
      const rows = await all(
        env,
        `SELECT a.*, u.name AS actor_name, u.hue AS actor_hue FROM audit a LEFT JOIN users u ON u.id = a.actor_id
         ORDER BY a.created_at DESC LIMIT ?`,
        [limit]
      );
      return json({ rows });
    },
  },
  // ── invitations ──────────────────────────────────────────────────────────
  {
    method: "POST",
    path: "/api/staff/invite",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_staff"))) return fail("forbidden", 403);
      const email = String(body?.email || "").trim().toLowerCase();
      const name = String(body?.name || "").trim();
      if (!email.includes("@") || !name) return fail("invalid_input");
      const existing = await one<any>(env, "SELECT id FROM users WHERE lower(email) = ?", [email]);
      if (existing) return fail("email_taken", 409);
      const token = publicToken("invt");
      const id = uid("invt");
      const expires = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
      await exec(
        env,
        `INSERT INTO invites (id,token,email,name,role,title,team_id,manager_id,invited_by,status,created_at,expires_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        [id, token, email, name, body?.role || "agent", body?.title || "", body?.team_id || null,
          body?.manager_id || null, user.id, "pending", nowIso(), expires]
      );
      const settings = await getSettings(env);
      const origin = new URL(body?.origin || "https://nexora-crm.local").origin;
      const link = `${origin}/invite/${token}`;
      const status = await emailStatus(env);
      let sent = false;
      if (status.configured) {
        const res = await sendEmail(env, {
          to: email,
          subject: `You are invited to ${settings.workspace_name}`,
          text: `Hello ${name},\n\n${user.name} invited you to ${settings.workspace_name} as ${body?.role || "agent"}.\nSet your password here: ${link}\n\nThis link expires in 7 days.`,
          html: `<p>Hello ${name},</p><p><strong>${user.name}</strong> invited you to <strong>${settings.workspace_name}</strong> as ${body?.role || "agent"}.</p><p><a href="${link}">Set your password</a></p><p>This link expires in 7 days.</p>`,
        });
        sent = res.ok;
      }
      await audit(env, user.id, "staff.invite", "invite", id, `${email} invited${sent ? " and emailed" : ""}`);
      return json({ id, token, link, sent, reason: sent ? null : "email_not_configured" });
    },
  },
  {
    method: "GET",
    path: "/api/invites",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_staff"))) return fail("forbidden", 403);
      const rows = await all(
        env,
        `SELECT i.*, u.name AS invited_by_name, (SELECT value FROM settings WHERE key='workspace_name') AS workspace_name
         FROM invites i LEFT JOIN users u ON u.id = i.invited_by ORDER BY i.created_at DESC LIMIT 50`
      );
      return json({ rows });
    },
  },
  {
    method: "DELETE",
    path: "/api/invites/:id",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_staff"))) return fail("forbidden", 403);
      await exec(env, "DELETE FROM invites WHERE id = ?", [params.id]);
      return json({ ok: true });
    },
  },
  {
    method: "GET",
    path: "/api/invite/:token",
    handler: async ({ env, params }) => {
      const invite = await one<any>(env, "SELECT * FROM invites WHERE token = ?", [params.token]);
      if (!invite) return fail("not_found", 404);
      if (invite.status !== "pending") return fail("invite_used", 410);
      if (invite.expires_at && new Date(invite.expires_at).getTime() < Date.now()) return fail("invite_expired", 410);
      const settings = await getSettings(env);
      return json({
        invite: { email: invite.email, name: invite.name, role: invite.role, title: invite.title },
        workspaceName: settings.workspace_name,
      });
    },
  },
  {
    method: "POST",
    path: "/api/invite/:token/accept",
    handler: async ({ env, params, body }) => {
      const invite = await one<any>(env, "SELECT * FROM invites WHERE token = ?", [params.token]);
      if (!invite) return fail("not_found", 404);
      if (invite.status !== "pending") return fail("invite_used", 410);
      const password = String(body?.password || "");
      const pwProblem = passwordProblem(password);
      if (pwProblem) return fail(pwProblem);
      const name = String(body?.name || invite.name || "").trim();
      const id = uid("usr");
      const hash = await hashPassword(password);
      const sessionToken = publicToken("ses");
      const expires = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
      await run(env, [
        {
          sql: `INSERT INTO users (id,name,email,password_hash,role,title,team_id,manager_id,quota_monthly,status,phone,hue,created_at,is_demo)
                VALUES (?,?,?,?,?,?,?,?,0,'active','',265,?,0)`,
          params: [id, name, invite.email, hash, invite.role, invite.title || "", invite.team_id || null, invite.manager_id || null, nowIso()],
        },
        { sql: "UPDATE invites SET status = 'accepted' WHERE id = ?", params: [invite.id] },
        {
          sql: "INSERT INTO sessions (token,user_id,created_at,expires_at) VALUES (?,?,?,?)",
          params: [sessionToken, id, nowIso(), expires],
        },
      ]);
      await audit(env, id, "staff.joined", "user", id, `${invite.email} accepted invitation`);
      await notify(env, null, "staff", name, invite.email, "/staff");
      return json(
        { ok: true, user_id: id },
        200,
        { "set-cookie": sessionCookie(sessionToken) }
      );
    },
  },
  // ── soft delete: trash, restore, hard delete ─────────────────────────────
  {
    method: "GET",
    path: "/api/trash",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      // Deleted records are a management view, not a counter one.
      if (!(await can(env, user, "restore_records"))) return fail("forbidden", 403);
      const entities: [string, string, string][] = [
        ["contacts", "contacts", "name"],
        ["companies", "companies", "name"],
        ["deals", "deals", "title"],
        ["leads", "leads", "name"],
        ["tasks", "tasks", "title"],
        ["events", "events", "title"],
        ["invoices", "invoices", "number"],
        ["orders", "orders", "number"],
        ["conversations", "conversations", "channel"],
        // Products were never in here, so a deleted item kept its code reserved
        // with no way to see it or get rid of it.
        ["products", "products", "name"],
      ];
      const rows: any[] = [];
      for (const [entity, table, label] of entities) {
        const deleted = await all(
          env,
          `SELECT t.id, t.${label} AS label, t.deleted_at, t.deleted_by, u.name AS deleted_by_name
           FROM ${table} t LEFT JOIN users u ON u.id = t.deleted_by
           WHERE t.deleted_at IS NOT NULL ORDER BY t.deleted_at DESC LIMIT 25`
        );
        for (const row of deleted) rows.push({ ...row, entity });
      }
      rows.sort((a, b) => String(b.deleted_at).localeCompare(String(a.deleted_at)));
      return json({ rows });
    },
  },
  {
    method: "POST",
    path: "/api/records/:entity/:id/restore",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "restore_records"))) return fail("forbidden", 403);
      const table = RECORD_TABLES[params.entity];
      if (!table) return fail("unknown_entity", 404);
      // Restoring a product whose code has since been given to a live item would
      // break the code the shop already prints, so it is refused by name.
      if (params.entity === "products") {
        const row = await one<any>(env, "SELECT code FROM products WHERE id = ?", [params.id]);
        const clash = await one<{ id: string }>(
          env,
          "SELECT id FROM products WHERE deleted_at IS NULL AND id <> ? AND upper(code) = upper(?)",
          [params.id, String(row?.code || "")]
        );
        if (clash) return fail("code_taken", 409);
      }
      await exec(env, `UPDATE ${table} SET deleted_at = NULL, deleted_by = NULL WHERE id = ?`, [params.id]);
      await audit(env, user.id, `${params.entity}.restore`, params.entity, params.id, "record restored");
      return json({ ok: true });
    },
  },
  {
    method: "DELETE",
    path: "/api/records/:entity/:id/hard",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      if (user.role !== "owner" && user.role !== "admin") return fail("owner_only", 403);
      const table = RECORD_TABLES[params.entity];
      if (!table) return fail("unknown_entity", 404);
      const statements: Stmt[] = [];
      if (params.entity === "invoices") {
        statements.push({ sql: "DELETE FROM invoice_items WHERE invoice_id = ?", params: [params.id] });
        // The drawer lines those payments wrote go with them, so a purged
        // invoice cannot leave cash behind in today's drawer.
        statements.push({
          sql: "DELETE FROM drawer_moves WHERE reference_type = 'invoice_payment' AND reference_id IN (SELECT id FROM invoice_payments WHERE invoice_id = ?)",
          params: [params.id],
        });
        // A payment row that outlived its invoice would still be counted by any
        // report that sums payments, so purging the invoice takes them with it.
        statements.push({ sql: "DELETE FROM invoice_payments WHERE invoice_id = ?", params: [params.id] });
      }
      if (params.entity === "orders") statements.push({ sql: "DELETE FROM order_items WHERE order_id = ?", params: [params.id] });
      if (params.entity === "conversations") statements.push({ sql: "DELETE FROM messages WHERE conversation_id = ?", params: [params.id] });
      if (params.entity === "products") {
        // Purging a product is also how its code is freed: the code column is
        // unique across deleted rows too, so the row has to go.
        statements.push({ sql: "UPDATE invoice_items SET product_id = NULL WHERE product_id = ?", params: [params.id] });
        statements.push({ sql: "UPDATE order_items SET product_id = NULL WHERE product_id = ?", params: [params.id] });
        statements.push({ sql: "DELETE FROM stock_movements WHERE product_id = ?", params: [params.id] });
      }
      statements.push({ sql: `DELETE FROM ${table} WHERE id = ?`, params: [params.id] });
      await run(env, statements);
      await audit(env, user.id, `${params.entity}.hard_delete`, params.entity, params.id, "permanent delete");
      return json({ ok: true });
    },
  },
  // ── backup & restore ─────────────────────────────────────────────────────
  {
    method: "GET",
    path: "/api/backup",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      // A full dump of the workspace is a technical power: the top level only.
      if (user.role !== "admin") return fail("owner_only", 403);
      const payload = await buildBackupPayload(env);
      return new Response(JSON.stringify(payload, null, 2), {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "content-disposition": `attachment; filename="nexora-backup-${nowIso().slice(0, 10)}.json"`,
          "cache-control": "no-store",
        },
      });
    },
  },
  {
    method: "POST",
    path: "/api/restore",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      if (user.role !== "admin") return fail("owner_only", 403);
      if (body?.format !== "nexora-backup") return fail("invalid_backup");
      const tables = body?.tables || {};
      const incomingUsers = Array.isArray(tables.users) ? tables.users : [];
      if (!incomingUsers.some((u: any) => u && u.role === "owner")) return fail("backup_has_no_owner");
      const statements: Stmt[] = [];
      // Wipe in dependency order, then insert in the reverse order.
      for (const table of [...BACKUP_TABLES].reverse()) {
        if (!Array.isArray(tables[table])) continue;
        statements.push({ sql: `DELETE FROM ${table}` });
      }
      for (const table of BACKUP_TABLES) {
        const rows = tables[table];
        if (!Array.isArray(rows)) continue;
        for (const row of rows) {
          const cols = Object.keys(row).filter((c) => COLUMN_SAFE.test(c));
          if (!cols.length) continue;
          statements.push({
            sql: `INSERT OR REPLACE INTO ${table} (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`,
            params: cols.map((c) => row[c]),
          });
        }
      }
      if (statements.length > 5000) return fail("backup_too_large", 413);
      await run(env, statements);
      if (body?.settings && typeof body.settings === "object") {
        const settingsStatements: Stmt[] = [];
        for (const [key, value] of Object.entries(body.settings)) {
          if (!COLUMN_SAFE.test(key)) continue;
          settingsStatements.push({
            sql: "INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)",
            params: [key, String(value ?? "")],
          });
        }
        await run(env, settingsStatements);
      }
      await audit(env, user.id, "workspace.restore", "workspace", "backup", "workspace restored from backup");
      return json({ ok: true, tables: Object.keys(tables).length });
    },
  },
  {
    method: "POST",
    path: "/api/invoices/:id/revoke",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_finance"))) return fail("forbidden", 403);
      await exec(env, "UPDATE invoices SET public_token = NULL, public_token_expires_at = NULL WHERE id = ?", [params.id]);
      await audit(env, user.id, "invoice.revoke", "invoice", params.id, "public link revoked");
      return json({ ok: true });
    },
  },

  // ── scheduled backups ────────────────────────────────────────────────────
  {
    method: "GET",
    path: "/api/backups",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      if (user.role !== "owner" && user.role !== "admin") return fail("owner_only", 403);
      const rows = await all<any>(
        env,
        "SELECT id, kind, created_at, size_bytes FROM backups ORDER BY created_at DESC LIMIT 40"
      );
      const settings = await getSettings(env);
      return json({
        rows,
        keep: { daily: 7, weekly: 4 },
        last_run: settings.last_backup_at || "",
        last_status: settings.last_backup_status || "",
        last_prune: settings.last_prune_at || "",
        last_prune_status: settings.last_prune_status || "",
        retention_days: Number(settings.audit_retention_days || 180),
        cron: "0 1 * * *",
      });
    },
  },
  {
    method: "POST",
    path: "/api/backups/run",
    handler: async ({ env, user, query }) => {
      requireUser({ env, user } as Ctx);
      if (user.role !== "owner" && user.role !== "admin") return fail("owner_only", 403);
      const limit = await rateLimit(env, `backup-run:${user.id}`, 6, 3600);
      if (!limit.allowed) return fail("too_many_requests", 429);
      const kind = String(query.get("kind") || "manual");
      if (kind === "maintenance") {
        const result = await runMaintenance(env);
        await audit(env, user.id, "backup.maintenance", "backup", "cron", "maintenance run triggered");
        return json({ ok: true, result });
      }
      const made = await createBackup(env, ["daily", "weekly", "manual"].includes(kind) ? kind : "manual");
      await audit(env, user.id, "backup.create", "backup", made.id, `${made.kind} backup ${Math.round(made.size / 1024)} KB`);
      return json({ ok: true, id: made.id, size: made.size, kind: made.kind });
    },
  },
  {
    method: "GET",
    path: "/api/backups/:id",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      if (user.role !== "owner" && user.role !== "admin") return fail("owner_only", 403);
      const row = await one<any>(env, "SELECT * FROM backups WHERE id = ?", [params.id]);
      if (!row) return fail("not_found", 404);
      return new Response(row.tables_json, {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "content-disposition": `attachment; filename="nexora-${row.kind}-${String(row.created_at).slice(0, 10)}.json"`,
          "cache-control": "no-store",
        },
      });
    },
  },
  {
    method: "POST",
    path: "/api/backups/:id/restore",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      if (user.role !== "owner" && user.role !== "admin") return fail("owner_only", 403);
      const row = await one<any>(env, "SELECT tables_json, kind FROM backups WHERE id = ?", [params.id]);
      if (!row) return fail("not_found", 404);
      if (row.kind === "audit") return fail("audit_export_not_restorable");
      const result = await applyBackup(env, JSON.parse(row.tables_json));
      if (!result.ok) return fail(result.error || "restore_failed");
      await audit(env, user.id, "backup.restore", "backup", params.id, "workspace restored from snapshot");
      return json({ ok: true });
    },
  },
  {
    method: "DELETE",
    path: "/api/backups/:id",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      if (user.role !== "owner" && user.role !== "admin") return fail("owner_only", 403);
      await exec(env, "DELETE FROM backups WHERE id = ?", [params.id]);
      return json({ ok: true });
    },
  },
];
