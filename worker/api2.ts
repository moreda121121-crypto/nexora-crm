// NEXORA CRM — HTTP API (inbox, tasks, calendar, invoices, staff, profile, settings, orders, public API)
import type { Env, Stmt } from "./db";
import { clientIp, normPhone, passwordProblem, rateLimit } from "./security";
import {
  all, can, exec, fail, getSettings, hashPassword, json, nowIso, one, permissionsFor, redactSettings,
  requireUser, run, uid, type Ctx, type Route,
} from "./api";
import { audit, notify } from "./integrations";
import { drawerMoveStmt, ensureDrawer, payMethod } from "./api6";

// Three levels only. Anything older maps onto the nearest one.
const roleOf = (v: any) => {
  const r = String(v || "sales");
  if (r === "admin") return "admin";
  if (r === "owner" || r === "manager") return "owner";
  return "sales";
};

const log = (env: Env, actorId: string | null, kind: string, subject: string, type = "", id = "") =>
  exec(env, "INSERT INTO activity (id,actor_id,kind,subject,entity_type,entity_id,created_at) VALUES (?,?,?,?,?,?,?)", [
    uid("act"), actorId, kind, subject, type, id, nowIso(),
  ]);

// An invoice line comes in two shapes: picked from the inventory (product_id set,
// so the sale can move stock) or typed by hand (free text, never touches stock).
// A picked line may also name the size that left the shelf.
type InvoiceLine = { description: string; description_ar: string; qty: number; unit_price: number; product_id: string | null; variant: string | null };

async function resolveLines(env: Env, items: any[]): Promise<InvoiceLine[] | null> {
  const ids = [...new Set(items.map((it) => (it?.product_id ? String(it.product_id) : "")).filter(Boolean))];
  const products = ids.length
    ? await all<any>(env, `SELECT id, name, name_ar FROM products WHERE deleted_at IS NULL AND id IN (${ids.map(() => "?").join(",")})`, ids)
    : [];
  const byId = new Map(products.map((row) => [String(row.id), row]));
  const lines: InvoiceLine[] = [];
  for (const it of items) {
    const wanted = it?.product_id ? String(it.product_id) : "";
    const product = wanted ? byId.get(wanted) : undefined;
    if (wanted && !product) return null;
    const description = String(it?.description ?? "").trim() || String(product?.name ?? "").trim();
    if (!description) continue;
    const qty = Number(it?.qty ?? 1);
    const unit_price = Number(it?.unit_price ?? 0);
    lines.push({
      description,
      description_ar: String(it?.description_ar ?? "").trim() || String(product?.name_ar ?? "").trim(),
      qty: Number.isFinite(qty) ? qty : 1,
      unit_price: Number.isFinite(unit_price) ? unit_price : 0,
      product_id: product ? String(product.id) : null,
      variant: String(it?.variant ?? it?.size ?? "").trim().slice(0, 16) || null,
    });
  }
  return lines;
}

// Every stock move is written down with the document that caused it, so a
// voided invoice can return exactly what it took.
const movementStmts = (
  moves: { id: string; qty: number; variant?: string | null }[],
  direction: 1 | -1,
  referenceType: string,
  referenceId: string,
  userId: string
): Stmt[] =>
  moves
    .filter((move) => Number(move.qty) > 0)
    .map((move) => ({
      sql: "INSERT INTO stock_movements (id,product_id,variant,qty,direction,reference_type,reference_id,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?)",
      params: [uid("mov"), move.id, move.variant || null, Math.abs(Number(move.qty)), direction, referenceType, referenceId, userId, nowIso()],
    }));

// Stock only ever moves for lines that point at a real product, and never below
// zero. When the item is counted per size, the size the line names moves with it.
const stockMoves = async (
  env: Env,
  moves: { id: string; qty: number; variant?: string | null }[],
  direction: 1 | -1
): Promise<Stmt[]> => {
  const ids = [...new Set(moves.map((m) => m.id))];
  if (!ids.length) return [];
  const rows = await all<any>(env, `SELECT id, size_stock FROM products WHERE id IN (${ids.map(() => "?").join(",")})`, ids);
  const byId = new Map(rows.map((r) => [String(r.id), r]));
  const out: Stmt[] = [];
  for (const move of moves) {
    const qty = Math.max(0, Number(move.qty) || 0);
    if (!qty) continue;
    let sizeStock: Record<string, number> = {};
    try {
      sizeStock = JSON.parse(String(byId.get(move.id)?.size_stock || "{}")) || {};
    } catch {
      sizeStock = {};
    }
    const wanted = move.variant ? String(move.variant).toLowerCase() : "";
    const key = wanted ? Object.keys(sizeStock).find((k) => k.toLowerCase() === wanted) : undefined;
    if (key) {
      sizeStock[key] = Math.max(0, Number(sizeStock[key] || 0) + direction * qty);
      out.push({
        sql: "UPDATE products SET stock = MAX(0, stock + ?), size_stock = ?, updated_at = ? WHERE id = ?",
        params: [direction * qty, JSON.stringify(sizeStock), nowIso(), move.id],
      });
    } else {
      out.push({
        sql: direction < 0
          ? "UPDATE products SET stock = MAX(0, stock + ?), updated_at = ? WHERE id = ?"
          : "UPDATE products SET stock = stock + ?, updated_at = ? WHERE id = ?",
        params: [direction * qty, nowIso(), move.id],
      });
    }
  }
  return out;
};

const invoiceTotals = (items: any[], taxRate: number, discount: number) => {
  const subtotal = items.reduce((s, i) => s + Number(i.qty || 0) * Number(i.unit_price || 0), 0);
  const tax = ((subtotal - discount) * taxRate) / 100;
  return { subtotal, tax, total: subtotal - discount + tax };
};

// What an invoice has actually taken in. Payments are real rows now, but an
// invoice marked paid before they existed has none: for that one the whole
// total counts as collected, which is what its status has always said.
const invoicePaid = (paymentsSum: number, status: string, total: number) =>
  Number(paymentsSum) > 0 ? Number(paymentsSum) : String(status) === "paid" ? Number(total) : 0;

// مسددة at zero balance, مسدد جزئي while money is in but a balance remains,
// and back to مرسلة if every payment is removed again. A void invoice stays void.
const paymentStatus = (paid: number, total: number, current: string) => {
  if (current === "void") return current;
  if (total > 0 && paid + 0.004 >= total) return "paid";
  if (paid > 0.004) return "partial";
  return current === "paid" || current === "partial" ? "sent" : current;
};

const invoiceMoney = async (env: Env, invoiceId: string) => {
  const invoice = await one<any>(env, "SELECT id, number, status, tax_rate, discount, stock_moved_at FROM invoices WHERE id = ?", [invoiceId]);
  if (!invoice) return null;
  const items = await all<any>(env, "SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY position", [invoiceId]);
  const totals = invoiceTotals(items, invoice.tax_rate, invoice.discount);
  const sum = await one<any>(env, "SELECT COALESCE(SUM(amount),0) AS paid, COUNT(*) AS rows FROM invoice_payments WHERE invoice_id = ?", [invoiceId]);
  const paid = invoicePaid(Number(sum?.paid || 0), String(invoice.status), totals.total);
  const due = Math.max(0, Math.round((totals.total - paid) * 100) / 100);
  return { invoice, totals, paid, due, rows: Number(sum?.rows || 0) };
};

export const routes2: Route[] = [
  // ── conversations ────────────────────────────────────────────────────────
  {
    method: "GET",
    path: "/api/conversations",
    handler: async ({ env, user, query }) => {
      requireUser({ env, user } as Ctx);
      const channel = query.get("channel") || "";
      const scope = query.get("scope") || "all";
      const where: string[] = ["v.deleted_at IS NULL"];
      const params: unknown[] = [];
      if (channel) { where.push("v.channel = ?"); params.push(channel); }
      if (scope === "mine") { where.push("v.assignee_id = ?"); params.push(user.id); }
      if (scope === "unread") where.push("v.unread > 0");
      const rows = await all(env, `SELECT v.*, c.name AS contact_name, c.name_ar AS contact_name_ar, c.email AS contact_email,
          c.phone AS contact_phone, c.relationship, m.name AS company_name, u.name AS assignee_name, u.hue AS assignee_hue
        FROM conversations v LEFT JOIN contacts c ON c.id = v.contact_id LEFT JOIN companies m ON m.id = c.company_id
        LEFT JOIN users u ON u.id = v.assignee_id WHERE ${where.join(" AND ")} ORDER BY v.last_message_at DESC`, params);
      const counts = await one<any>(env, `SELECT COUNT(*) AS total,
          SUM(CASE WHEN unread > 0 THEN 1 ELSE 0 END) AS unread,
          SUM(CASE WHEN channel = 'whatsapp' THEN 1 ELSE 0 END) AS whatsapp,
          SUM(CASE WHEN channel = 'instagram' THEN 1 ELSE 0 END) AS instagram,
          SUM(CASE WHEN channel = 'facebook' THEN 1 ELSE 0 END) AS facebook,
          SUM(CASE WHEN channel = 'email' THEN 1 ELSE 0 END) AS email FROM conversations`);
      return json({ rows, counts });
    },
  },
  {
    method: "GET",
    path: "/api/conversations/:id",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      const conversation = await one<any>(env, `SELECT v.*, c.name AS contact_name, c.email AS contact_email,
          c.phone AS contact_phone, c.relationship, c.id AS contact_id, m.name AS company_name, u.name AS assignee_name
        FROM conversations v LEFT JOIN contacts c ON c.id = v.contact_id LEFT JOIN companies m ON m.id = c.company_id
        LEFT JOIN users u ON u.id = v.assignee_id WHERE v.id = ?`, [params.id]);
      if (!conversation) return fail("not_found", 404);
      const messages = await all(env, "SELECT * FROM messages WHERE conversation_id = ? ORDER BY sent_at", [params.id]);
      return json({ conversation, messages });
    },
  },
  {
    method: "POST",
    path: "/api/conversations/:id/messages",
    handler: async ({ env, user, params, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "edit_records"))) return fail("forbidden", 403);
      const text = String(body?.body || "").trim();
      if (!text) return fail("empty_message");
      const id = uid("msg");
      const ts = nowIso();
      await run(env, [
        {
          sql: "INSERT INTO messages (id,conversation_id,direction,author_name,body,sent_at,is_demo) VALUES (?,?,?,?,?,?,0)",
          params: [id, params.id, "out", user.name, text, ts],
        },
        {
          sql: "UPDATE conversations SET last_message_at = ?, last_message_preview = ?, unread = 0 WHERE id = ?",
          params: [ts, text.slice(0, 140), params.id],
        },
      ]);
      return json({ id, sent_at: ts });
    },
  },
  {
    method: "POST",
    path: "/api/conversations/:id/read",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      await exec(env, "UPDATE conversations SET unread = 0 WHERE id = ?", [params.id]);
      return json({ ok: true });
    },
  },
  {
    method: "POST",
    path: "/api/conversations",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "edit_records"))) return fail("forbidden", 403);
      if (!body?.contact_id) return fail("contact_required");
      const id = uid("conv");
      await exec(env, `INSERT INTO conversations (id,contact_id,channel,subject,status,unread,assignee_id,last_message_at,last_message_preview,created_at,is_demo)
        VALUES (?,?,?,?,?,?,?,?,?,?,0)`, [
        id, body.contact_id, body.channel || "whatsapp", body.subject || "", "open", 0, user.id, nowIso(), "", nowIso(),
      ]);
      return json({ id });
    },
  },
  {
    method: "PATCH",
    path: "/api/conversations/:id",
    handler: async ({ env, user, params, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "edit_records"))) return fail("forbidden", 403);
      const fields: string[] = [];
      const values: unknown[] = [];
      for (const key of ["status", "assignee_id", "subject", "channel"]) {
        if (body?.[key] !== undefined) { fields.push(`${key} = ?`); values.push(body[key]); }
      }
      if (!fields.length) return fail("nothing_to_update");
      values.push(params.id);
      await exec(env, `UPDATE conversations SET ${fields.join(", ")} WHERE id = ?`, values);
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
      await log(env, user.id, "conversations.delete", "deleted conversation", "conversations", params.id);
      return json({ ok: true });
    },
  },
  // ── tasks ────────────────────────────────────────────────────────────────
  {
    method: "GET",
    path: "/api/tasks",
    handler: async ({ env, user, query }) => {
      requireUser({ env, user } as Ctx);
      const scope = query.get("scope") || "all";
      const where: string[] = ["1=1"];
      const params: unknown[] = [];
      if (scope === "mine") { where.push("t.assignee_id = ?"); params.push(user.id); }
      if (scope === "open") where.push("t.status = 'open'");
      where.push("t.deleted_at IS NULL");
      if (scope === "done") where.push("t.status = 'done'");
      const rows = await all(env, `SELECT t.*, c.name AS contact_name, d.title AS deal_title,
          u.name AS assignee_name, u.hue AS assignee_hue
        FROM tasks t LEFT JOIN contacts c ON c.id = t.contact_id LEFT JOIN deals d ON d.id = t.deal_id
        LEFT JOIN users u ON u.id = t.assignee_id WHERE ${where.join(" AND ")}
        ORDER BY CASE WHEN t.status = 'open' THEN 0 ELSE 1 END, t.due_date`, params);
      const counts = await one<any>(env, `SELECT COUNT(*) AS total,
          SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open_count,
          SUM(CASE WHEN status = 'open' AND due_date < ? THEN 1 ELSE 0 END) AS overdue,
          SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done_count FROM tasks`,
        [new Date().toISOString().slice(0, 10)]);
      return json({ rows, counts });
    },
  },
  {
    method: "POST",
    path: "/api/tasks",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "edit_records"))) return fail("forbidden", 403);
      if (!String(body?.title || "").trim()) return fail("title_required");
      const id = uid("task");
      await exec(env, `INSERT INTO tasks (id,title,notes,due_date,priority,status,contact_id,deal_id,assignee_id,created_by,created_at,is_demo)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,0)`, [
        id, body.title, body.notes || "", body.due_date || null, body.priority || "normal", "open",
        body.contact_id || null, body.deal_id || null, body.assignee_id || user.id, user.id, nowIso(),
      ]);
      return json({ id });
    },
  },
  {
    method: "PATCH",
    path: "/api/tasks/:id",
    handler: async ({ env, user, params, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "edit_records"))) return fail("forbidden", 403);
      const fields: string[] = [];
      const values: unknown[] = [];
      for (const key of ["title", "notes", "due_date", "priority", "status", "contact_id", "deal_id", "assignee_id"]) {
        if (body?.[key] !== undefined) { fields.push(`${key} = ?`); values.push(body[key]); }
      }
      if (body?.status !== undefined) {
        fields.push("completed_at = ?");
        values.push(body.status === "done" ? nowIso() : null);
      }
      if (!fields.length) return fail("nothing_to_update");
      values.push(params.id);
      await exec(env, `UPDATE tasks SET ${fields.join(", ")} WHERE id = ?`, values);
      return json({ ok: true });
    },
  },
  {
    method: "DELETE",
    path: "/api/tasks/:id",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "edit_records"))) return fail("forbidden", 403);
      await exec(env, "UPDATE tasks SET deleted_at = ?, deleted_by = ? WHERE id = ?", [nowIso(), user.id, params.id]);
      return json({ ok: true });
    },
  },
  // ── calendar ─────────────────────────────────────────────────────────────
  {
    method: "GET",
    path: "/api/events",
    handler: async ({ env, user, query }) => {
      requireUser({ env, user } as Ctx);
      const from = query.get("from") || new Date(Date.now() - 30 * 864e5).toISOString();
      const to = query.get("to") || new Date(Date.now() + 60 * 864e5).toISOString();
      const rows = await all(env, `SELECT e.*, c.name AS contact_name, u.name AS owner_name, u.hue AS owner_hue
        FROM events e LEFT JOIN contacts c ON c.id = e.contact_id LEFT JOIN users u ON u.id = e.owner_id
        WHERE e.start_at >= ? AND e.start_at <= ? AND e.deleted_at IS NULL ORDER BY e.start_at`, [from, to]);
      return json({ rows });
    },
  },
  {
    method: "POST",
    path: "/api/events",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "edit_records"))) return fail("forbidden", 403);
      if (!String(body?.title || "").trim() || !body?.start_at) return fail("invalid_input");
      const id = uid("evt");
      await exec(env, `INSERT INTO events (id,title,type,start_at,end_at,location,contact_id,owner_id,notes,created_at,is_demo)
        VALUES (?,?,?,?,?,?,?,?,?,?,0)`, [
        id, body.title, body.type || "meeting", body.start_at, body.end_at || null, body.location || "",
        body.contact_id || null, body.owner_id || user.id, body.notes || "", nowIso(),
      ]);
      return json({ id });
    },
  },
  {
    method: "PATCH",
    path: "/api/events/:id",
    handler: async ({ env, user, params, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "edit_records"))) return fail("forbidden", 403);
      const fields: string[] = [];
      const values: unknown[] = [];
      for (const key of ["title", "type", "start_at", "end_at", "location", "contact_id", "owner_id", "notes"]) {
        if (body?.[key] !== undefined) { fields.push(`${key} = ?`); values.push(body[key]); }
      }
      if (!fields.length) return fail("nothing_to_update");
      values.push(params.id);
      await exec(env, `UPDATE events SET ${fields.join(", ")} WHERE id = ?`, values);
      return json({ ok: true });
    },
  },
  {
    method: "DELETE",
    path: "/api/events/:id",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "edit_records"))) return fail("forbidden", 403);
      await exec(env, "UPDATE events SET deleted_at = ?, deleted_by = ? WHERE id = ?", [nowIso(), user.id, params.id]);
      return json({ ok: true });
    },
  },
  // ── invoices ─────────────────────────────────────────────────────────────
  {
    method: "GET",
    path: "/api/invoices",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      const rows = await all(env, `SELECT v.*, c.name AS contact_name, c.email AS contact_email, c.phone AS contact_phone, m.name AS company_name,
          (SELECT COALESCE(SUM(qty * unit_price),0) FROM invoice_items i WHERE i.invoice_id = v.id) AS subtotal,
          (SELECT COALESCE(SUM(amount),0) FROM invoice_payments p WHERE p.invoice_id = v.id) AS payments_sum
        FROM invoices v LEFT JOIN contacts c ON c.id = v.contact_id LEFT JOIN companies m ON m.id = c.company_id
        WHERE v.deleted_at IS NULL ORDER BY v.issue_date DESC, v.created_at DESC, v.number DESC`);
      const withTotals = rows.map((r: any) => {
        const t = invoiceTotals([{ qty: 1, unit_price: r.subtotal }], r.tax_rate, r.discount);
        const paid = invoicePaid(Number(r.payments_sum || 0), String(r.status), t.total);
        return { ...r, total: t.total, tax: t.tax, paid, due: Math.max(0, Math.round((t.total - paid) * 100) / 100) };
      });
      const counts = await one<any>(env, `SELECT COUNT(*) AS total,
          SUM(CASE WHEN status = 'draft' THEN 1 ELSE 0 END) AS draft,
          SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sent,
          SUM(CASE WHEN status = 'partial' THEN 1 ELSE 0 END) AS partial,
          SUM(CASE WHEN status = 'paid' THEN 1 ELSE 0 END) AS paid FROM invoices`);
      return json({ rows: withTotals, counts });
    },
  },
  {
    method: "GET",
    path: "/api/invoices/:id",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      const invoice = await one<any>(env, `SELECT v.*, c.name AS contact_name, c.email AS contact_email, c.phone AS contact_phone,
          c.title AS contact_title, m.name AS company_name, m.city AS company_city, m.country AS company_country,
          d.title AS deal_title, cu.name AS cashier_name
        FROM invoices v LEFT JOIN contacts c ON c.id = v.contact_id LEFT JOIN companies m ON m.id = c.company_id
        LEFT JOIN deals d ON d.id = v.deal_id LEFT JOIN users cu ON cu.id = v.created_by WHERE v.id = ?`, [params.id]);
      if (!invoice) return fail("not_found", 404);
      const items = await all(env, "SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY position", [params.id]);
      const totals = invoiceTotals(items, invoice.tax_rate, invoice.discount);
      const settings = await getSettings(env);
      const payments = await all<any>(env, `SELECT p.*, u.name AS user_name FROM invoice_payments p
          LEFT JOIN users u ON u.id = p.created_by
        WHERE p.invoice_id = ? ORDER BY p.paid_at DESC, p.created_at DESC`, [params.id]);
      const paidSum = payments.reduce((s, p) => s + Number(p.amount || 0), 0);
      const paid = invoicePaid(paidSum, String(invoice.status), totals.total);
      return json({ invoice, items, totals, settings, payments, paid, due: Math.max(0, Math.round((totals.total - paid) * 100) / 100) });
    },
  },
  {
    method: "POST",
    path: "/api/invoices",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_finance"))) return fail("forbidden", 403);
      const items: any[] = Array.isArray(body?.items) ? body.items : [];
      if (!items.length) return fail("items_required");
      const year = new Date().getFullYear();
      // The invoice number only ever moves forward. It used to be "the number of
      // the most recently created invoice plus one", so purging an invoice handed
      // its number to the next sale: two different invoices could both print
      // INV-2026-1008. A counter per year in settings is incremented atomically,
      // and the unique index is the backstop, so a number can never be issued
      // twice. A purged invoice leaves a gap, which is honest on a till.
      const seqKey = `invoice_seq_${year}`;
      await run(env, [
        { sql: "CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_number ON invoices(number)", params: [] },
        {
          sql: `INSERT OR IGNORE INTO settings (key, value)
                VALUES (?, (SELECT COALESCE(MAX(CAST(SUBSTR(number, 10) AS INTEGER)), 1000) FROM invoices WHERE number LIKE ?))`,
          params: [seqKey, `INV-${year}-%`],
        },
      ], true);
      let seq: number | null = null;
      try {
        const bumped = await one<any>(
          env,
          "UPDATE settings SET value = CAST(value AS INTEGER) + 1 WHERE key = ? RETURNING value",
          [seqKey]
        );
        seq = bumped?.value !== undefined ? Number(bumped.value) : null;
      } catch {
        seq = null;
      }
      if (seq === null) {
        const bumped = await one<any>(env, "UPDATE settings SET value = CAST(value AS INTEGER) + 1 WHERE key = ?", [seqKey]);
        const read = await one<any>(env, "SELECT value FROM settings WHERE key = ?", [seqKey]);
        seq = Number(read?.value ?? 0);
      }
      if (!Number.isFinite(seq) || seq < 1001) seq = 1001;
      const number = `INV-${year}-${seq}`;
      const id = uid("inv");
      const status = String(body?.status || "draft");
      const lines = await resolveLines(env, items);
      if (!lines) return fail("unknown_product", 422);
      if (!lines.length) return fail("items_required");
      const stockLines = lines.filter((line) => line.product_id && line.qty > 0);
      const movesStock = status !== "draft" && stockLines.length > 0;
      const statements: Stmt[] = [{
        sql: `INSERT INTO invoices (id,number,contact_id,deal_id,issue_date,due_date,currency,status,tax_rate,discount,notes,stock_moved_at,created_at,updated_at,is_demo,payment_method,created_by)
              VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?)`,
        params: [id, number, body.contact_id || null, body.deal_id || null, body.issue_date || nowIso().slice(0, 10),
          body.due_date || null, body.currency || "EGP", status, Number(body.tax_rate ?? 0),
          Number(body.discount ?? 0), body.notes || "", movesStock ? nowIso() : null, nowIso(), nowIso(), payMethod(body.payment_method), user.id],
      }];
      lines.forEach((it, i) => statements.push({
        sql: "INSERT INTO invoice_items (id,invoice_id,description,description_ar,qty,unit_price,position,product_id,variant) VALUES (?,?,?,?,?,?,?,?,?)",
        params: [uid("item"), id, it.description, it.description_ar, it.qty, it.unit_price, i, it.product_id, it.variant],
      }));
      if (movesStock) {
        const taken = stockLines.map((l) => ({ id: l.product_id!, qty: l.qty, variant: l.variant }));
        statements.push(...(await stockMoves(env, taken, -1)));
        statements.push(...movementStmts(taken, -1, "invoice", id, user.id));
      }
      try {
        await run(env, statements);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (!/UNIQUE/i.test(message)) throw err;
        // Another writer took that number in the same instant: take the next one.
        const retry = await one<any>(
          env,
          "UPDATE settings SET value = CAST(value AS INTEGER) + 1 WHERE key = ? RETURNING value",
          [seqKey]
        );
        const retrySeq = Number(retry?.value ?? 0) || seq + 1;
        const retryNumber = `INV-${year}-${retrySeq}`;
        statements[0].params[1] = retryNumber;
        await run(env, statements);
        return json({ id, number: retryNumber });
      }
      if (movesStock) await audit(env, user.id, "invoice.stock", "invoice", id, `${number}: ${stockLines.length} stock line(s) taken`);
      await log(env, user.id, "invoice", `created invoice ${number}`, "invoice", id);
      return json({ id, number });
    },
  },
  {
    method: "PATCH",
    path: "/api/invoices/:id",
    handler: async ({ env, user, params, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_finance"))) return fail("forbidden", 403);
      // Once an invoice is saved it belongs to the shop, not to whoever is
      // standing at the till: changing or voiding it is the owner's decision.
      // Staff still take payments and print, which are their own routes.
      if (user.role !== "owner" && user.role !== "admin") return fail("invoice_locked", 409);
      const existing = await one<any>(env, "SELECT number, status, stock_moved_at FROM invoices WHERE id = ?", [params.id]);
      if (!existing) return fail("not_found", 404);
      const fields: string[] = [];
      const values: unknown[] = [];
      for (const key of ["contact_id", "deal_id", "issue_date", "due_date", "currency", "status", "tax_rate", "discount", "notes"]) {
        if (body?.[key] !== undefined) { fields.push(`${key} = ?`); values.push(body[key]); }
      }
      if (body?.items) {
        if (existing.stock_moved_at) return fail("items_locked", 409);
        const lines = await resolveLines(env, body.items as any[]);
        if (!lines) return fail("unknown_product", 422);
        const statements: Stmt[] = [{ sql: "DELETE FROM invoice_items WHERE invoice_id = ?", params: [params.id] }];
        lines.forEach((it, i) => statements.push({
          sql: "INSERT INTO invoice_items (id,invoice_id,description,description_ar,qty,unit_price,position,product_id,variant) VALUES (?,?,?,?,?,?,?,?,?)",
          params: [uid("item"), params.id, it.description, it.description_ar, it.qty, it.unit_price, i, it.product_id, it.variant],
        }));
        await run(env, statements);
      }
      if (fields.length) {
        fields.push("updated_at = ?"); values.push(nowIso()); values.push(params.id);
        await exec(env, `UPDATE invoices SET ${fields.join(", ")} WHERE id = ?`, values);
      }
      const nextStatus = body?.status !== undefined ? String(body.status) : String(existing.status || "draft");
      if (!existing.stock_moved_at && (nextStatus === "sent" || nextStatus === "paid")) {
        const rows = await all<any>(env, "SELECT product_id, qty, variant FROM invoice_items WHERE invoice_id = ? AND product_id IS NOT NULL", [params.id]);
        const moving = rows.filter((row) => Number(row.qty) > 0);
        if (moving.length) {
          await run(env, [
            ...(await stockMoves(env, moving.map((row) => ({ id: String(row.product_id), qty: Number(row.qty), variant: row.variant })), -1)),
            ...movementStmts(moving.map((row) => ({ id: String(row.product_id), qty: Number(row.qty), variant: row.variant })), -1, "invoice", params.id, user.id),
            { sql: "UPDATE invoices SET stock_moved_at = ? WHERE id = ?", params: [nowIso(), params.id] },
          ]);
          await audit(env, user.id, "invoice.stock", "invoice", params.id, `${existing.number}: ${moving.length} stock line(s) taken`);
        }
      } else if (existing.stock_moved_at && nextStatus === "void") {
        const rows = await all<any>(env, "SELECT product_id, qty, variant FROM invoice_items WHERE invoice_id = ? AND product_id IS NOT NULL", [params.id]);
        const moving = rows.filter((row) => Number(row.qty) > 0);
        await run(env, [
          ...(await stockMoves(env, moving.map((row) => ({ id: String(row.product_id), qty: Number(row.qty), variant: row.variant })), 1)),
          ...movementStmts(moving.map((row) => ({ id: String(row.product_id), qty: Number(row.qty), variant: row.variant })), 1, "invoice", params.id, user.id),
          { sql: "UPDATE invoices SET stock_moved_at = NULL WHERE id = ?", params: [params.id] },
        ]);
        await audit(env, user.id, "invoice.stock", "invoice", params.id, `${existing.number}: voided, ${moving.length} stock line(s) returned`);
      }
      if (body?.status) {
        await log(env, user.id, "invoice", `marked ${existing.number} as ${body.status}`, "invoice", params.id);
      }
      return json({ ok: true });
    },
  },
  {
    method: "DELETE",
    path: "/api/invoices/:id",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_finance"))) return fail("forbidden", 403);
      // Only the owner removes an invoice. Anyone else gets a refusal they can
      // read, not a silent no-op.
      if (user.role !== "owner" && user.role !== "admin") return fail("owner_only", 403);
      await run(env, [
        { sql: "UPDATE invoices SET deleted_at = ?, deleted_by = ? WHERE id = ?", params: [nowIso(), user.id, params.id] },
      ]);
      return json({ ok: true });
    },
  },
  {
    // One payment, one dated row. The status follows the balance: مسددة when
    // nothing is left, مسدد جزئي while something is, and back to مرسلة if the
    // payments are removed. The first payment on a draft invoice is also the
    // moment the sale really happened, so the stock moves then and only then.
    method: "POST",
    path: "/api/invoices/:id/payments",
    handler: async ({ env, user, params, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_finance"))) return fail("forbidden", 403);
      const invoice = await one<any>(env, "SELECT id, number, status, tax_rate, discount, stock_moved_at, issue_date FROM invoices WHERE id = ? AND deleted_at IS NULL", [params.id]);
      if (!invoice) return fail("not_found", 404);
      if (invoice.status === "void") return fail("invoice_void", 409);
      const amount = Math.round(Number(body?.amount ?? 0) * 100) / 100;
      if (!Number.isFinite(amount) || amount <= 0) return fail("amount_required", 422);
      const paidAt = String(body?.paid_at || "").trim() || nowIso();
      const method = payMethod(body?.method);
      const payId = uid("pay");
      const drawer = await ensureDrawer(env, user.id);
      const before = await invoiceMoney(env, params.id);
      if (!before) return fail("not_found", 404);
      const statements: Stmt[] = [{
        sql: "INSERT INTO invoice_payments (id,invoice_id,amount,paid_at,method,note,created_by,created_at,drawer_id) VALUES (?,?,?,?,?,?,?,?,?)",
        params: [payId, params.id, amount, paidAt, method, String(body?.note ?? ""), user.id, nowIso(), drawer?.id ?? null],
      },
      // The money lands in the drawer of the person who took it, on the day they
      // took it, in the method the customer actually used.
      drawerMoveStmt({
        drawerId: String(drawer?.id || ""), userId: user.id, direction: 1, method, amount,
        referenceType: "invoice_payment", referenceId: payId, note: String(invoice.number || ""),
      })];
      // An invoice that was marked paid before payments existed has no rows and
      // already counts its whole total as collected. The first payment on one of
      // those gets the rest recorded beside it, so the sums stay true instead of
      // making a settled invoice look half paid. The note says it was carried in.
      if (before.rows === 0 && String(invoice.status) === "paid" && amount < before.totals.total) {
        statements.push({
          sql: "INSERT INTO invoice_payments (id,invoice_id,amount,paid_at,method,note,created_by,created_at) VALUES (?,?,?,?,?,?,?,?)",
          params: [uid("pay"), params.id, Math.round((before.totals.total - amount) * 100) / 100, paidAt, "other", "settled before payments were recorded", user.id, nowIso()],
        });
      }
      await run(env, statements);
      const after = await invoiceMoney(env, params.id);
      if (!after) return fail("not_found", 404);
      const status = paymentStatus(after.paid, after.totals.total, String(invoice.status));
      if (status !== invoice.status) {
        await exec(env, "UPDATE invoices SET status = ?, updated_at = ? WHERE id = ?", [status, nowIso(), params.id]);
      }
      if (!invoice.stock_moved_at && (status === "paid" || status === "partial")) {
        const rows = await all<any>(env, "SELECT product_id, qty, variant FROM invoice_items WHERE invoice_id = ? AND product_id IS NOT NULL", [params.id]);
        const moving = rows.filter((row) => Number(row.qty) > 0);
        if (moving.length) {
          const lines = moving.map((row) => ({ id: String(row.product_id), qty: Number(row.qty), variant: row.variant }));
          await run(env, [
            ...(await stockMoves(env, lines, -1)),
            ...movementStmts(lines, -1, "invoice", params.id, user.id),
            { sql: "UPDATE invoices SET stock_moved_at = ? WHERE id = ?", params: [nowIso(), params.id] },
          ]);
          await audit(env, user.id, "invoice.stock", "invoice", params.id, `${invoice.number}: ${moving.length} stock line(s) taken`);
        }
      }
      await log(env, user.id, "invoice", `payment ${amount} on ${invoice.number}`, "invoice", params.id);
      return json({ ok: true, id: payId, paid: after.paid, due: after.due, status });
    },
  },
  {
    method: "DELETE",
    path: "/api/invoices/:id/payments/:paymentId",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_finance"))) return fail("forbidden", 403);
      const invoice = await one<any>(env, "SELECT id, number, status FROM invoices WHERE id = ?", [params.id]);
      if (!invoice) return fail("not_found", 404);
      await run(env, [
        { sql: "DELETE FROM invoice_payments WHERE id = ? AND invoice_id = ?", params: [params.paymentId, params.id] },
        // A removed payment takes its money out of the drawer too, so the cash
        // figure on the drawer screen is never larger than the till says.
        { sql: "DELETE FROM drawer_moves WHERE reference_type = 'invoice_payment' AND reference_id = ?", params: [params.paymentId] },
      ]);
      const after = await invoiceMoney(env, params.id);
      if (!after) return fail("not_found", 404);
      const status = paymentStatus(after.paid, after.totals.total, String(invoice.status));
      if (status !== invoice.status) {
        await exec(env, "UPDATE invoices SET status = ?, updated_at = ? WHERE id = ?", [status, nowIso(), params.id]);
      }
      await log(env, user.id, "invoice", `payment removed from ${invoice.number}`, "invoice", params.id);
      return json({ ok: true, paid: after.paid, due: after.due, status });
    },
  },
  // ── staff, teams, roles ──────────────────────────────────────────────────
  {
    method: "GET",
    path: "/api/staff",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      // The staff list carries everyone's address and level: the counter has no
      // business reading it, and the menu already keeps them out of the screen.
      if (!(await can(env, user, "manage_staff"))) return fail("forbidden", 403);
      const [users, teams, settings] = await Promise.all([
        all(env, `SELECT u.id,u.name,u.name_ar,u.email,u.role,u.title,u.title_ar,u.team_id,u.manager_id,u.status,u.hue,
            u.quota_monthly,u.phone,u.created_at,
            (SELECT COUNT(*) FROM contacts c WHERE c.owner_id = u.id) AS contacts_owned,
            (SELECT COALESCE(SUM(d.value),0) FROM deals d WHERE d.owner_id = u.id AND d.stage_id = 'won') AS won_value,
            (SELECT COALESCE(SUM(d.value),0) FROM deals d WHERE d.owner_id = u.id AND d.stage_id NOT IN ('won','lost')) AS pipeline_value
          FROM users u ORDER BY u.created_at`),
        all(env, `SELECT t.*, (SELECT COUNT(*) FROM users u WHERE u.team_id = t.id) AS member_count,
            (SELECT COALESCE(SUM(d.value),0) FROM deals d JOIN users u2 ON u2.id = d.owner_id
              WHERE u2.team_id = t.id AND d.stage_id NOT IN ('won','lost')) AS pipeline_value
          FROM teams t ORDER BY t.created_at`),
        getSettings(env),
      ]);
      return json({ users, teams, rolePermissions: JSON.parse(settings.role_permissions || "{}") });
    },
  },
  {
    method: "POST",
    path: "/api/staff",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_staff"))) return fail("forbidden", 403);
      const name = String(body?.name || "").trim();
      // Four fields and nothing else: a name, a phone, a level and a password.
      // The phone is the login, so it is the identifier that has to be unique.
      const digits = String(body?.phone || "").replace(/[^0-9]/g, "");
      let email = String(body?.email || "").trim().toLowerCase();
      if (!name) return fail("invalid_input");
      // The name is the login now, so it has to point at one person.
      const sameName = await one<any>(env, "SELECT id FROM users WHERE lower(trim(name)) = lower(trim(?))", [name]);
      if (sameName) return fail("name_taken", 409);
      // A person needs a name and a password. The phone is a contact field, not
      // a requirement: a shop hires people who do not want their number in it.
      if (!email && !digits) email = "";
      if (digits && (digits.length < 9 || digits.length > 15)) return fail("phone_invalid", 422);
      if (digits) {
        // Compared in normalised form, so +201129430899 and 01129430899 are the
        // same number and cannot become two people.
        const phoneKey = normPhone(digits);
        const withPhone = await all<any>(env, "SELECT id, phone FROM users WHERE phone IS NOT NULL AND phone <> ''");
        const samePhone = withPhone.find((u) => normPhone(u.phone) === phoneKey);
        if (samePhone) return fail("phone_taken", 409);
        // No address given: the row still needs one internally, and this one is
        // unreachable from outside, so the phone stays the only way in.
        if (!email) email = `${digits}@phone.local`;
      }
      // No phone and no address: the row still needs an address internally, and
      // this one is unreachable from outside, so the name stays the only way in.
      if (!email) {
        const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "user";
        email = `${slug}-${Math.random().toString(36).slice(2, 7)}@local.invalid`;
      }
      if (!email.includes("@")) return fail("invalid_input");
      const existing = await one<any>(env, "SELECT id FROM users WHERE lower(email) = ?", [email]);
      if (existing) return fail("email_taken", 409);
      const password = String(body?.password || "");
      const pwProblem = passwordProblem(password);
      if (pwProblem) return fail(pwProblem);
      const id = uid("usr");
      await exec(env, `INSERT INTO users (id,name,name_ar,email,password_hash,role,title,title_ar,team_id,manager_id,quota_monthly,status,phone,hue,created_at,is_demo)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)`, [
        id, name, body?.name_ar || "", email, await hashPassword(password), roleOf(body?.role),
        body?.title || "", body?.title_ar || "", body?.team_id || null, body?.manager_id || null,
        Number(body?.quota_monthly ?? 0), "active", digits || body?.phone || "", Math.floor(Math.random() * 60) + 230, nowIso(),
      ]);
      await log(env, user.id, "staff", `added ${name} as ${body?.role || "agent"}`, "user", id);
      // Never echoed back: it went in hashed and cannot be read out again.
      return json({ id });
    },
  },
  {
    method: "PATCH",
    path: "/api/staff/:id",
    handler: async ({ env, user, params, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_staff"))) return fail("forbidden", 403);
      const target = await one<any>(env, "SELECT * FROM users WHERE id = ?", [params.id]);
      if (!target) return fail("not_found", 404);
      if (target.role === "owner" && user.role !== "owner" && user.role !== "admin") return fail("forbidden", 403);
      const fields: string[] = [];
      const values: unknown[] = [];
      for (const key of ["name", "name_ar", "title", "title_ar", "role", "team_id", "manager_id", "quota_monthly", "status", "phone"]) {
        if (body?.[key] !== undefined) { fields.push(`${key} = ?`); values.push(body[key]); }
      }
      // An address is a login: it is unique across the workspace, so a second
      // account can never be created on the owner's own email.
      if (body?.email !== undefined) {
        const email = String(body.email || "").trim().toLowerCase();
        if (!email || !email.includes("@")) return fail("email_invalid");
        const clash = await one<any>(env, "SELECT id FROM users WHERE lower(email) = ? AND id <> ?", [email, params.id]);
        if (clash) return fail("email_taken", 409);
        fields.push("email = ?");
        values.push(email);
      }
      if (body?.phone !== undefined) {
        const digits = String(body.phone || "").replace(/[^0-9]/g, "");
        if (digits && (digits.length < 9 || digits.length > 15)) return fail("phone_invalid", 422);
        if (digits) {
          const phoneKey = normPhone(digits);
          const withPhone = await all<any>(env, "SELECT id, phone FROM users WHERE phone IS NOT NULL AND phone <> '' AND id <> ?", [params.id]);
          const samePhone = withPhone.find((u) => normPhone(u.phone) === phoneKey);
          if (samePhone) return fail("phone_taken", 409);
        }
        fields.push("phone = ?");
        values.push(digits);
      }
      if (body?.name !== undefined) {
        const name = String(body.name || "").trim();
        if (!name) return fail("invalid_input");
        const clash = await one<any>(env, "SELECT id FROM users WHERE lower(trim(name)) = lower(trim(?)) AND id <> ?", [name, params.id]);
        if (clash) return fail("name_taken", 409);
      }
      if (body?.password) {
        if (String(body.password).length < 8) return fail("password_too_short");
        fields.push("password_hash = ?");
        values.push(await hashPassword(String(body.password)));
      }
      if (!fields.length) return fail("nothing_to_update");
      values.push(params.id);
      await exec(env, `UPDATE users SET ${fields.join(", ")} WHERE id = ?`, values);
      return json({ ok: true });
    },
  },
  {
    // Another address for the same account, for the person who has been typing
    // a different one for months. An address belongs to exactly one account.
    method: "POST",
    path: "/api/staff/:id/aliases",
    handler: async ({ env, user, params, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_staff"))) return fail("forbidden", 403);
      const email = String(body?.email || "").trim().toLowerCase();
      if (!email || !email.includes("@")) return fail("email_invalid");
      const taken = await one<any>(env, "SELECT id FROM users WHERE lower(email) = ?", [email]);
      const aliased = await one<any>(env, "SELECT user_id FROM login_aliases WHERE lower(email) = ?", [email]);
      if (taken || aliased) return fail("email_taken", 409);
      await exec(env, "INSERT INTO login_aliases (email, user_id, created_at) VALUES (?,?,?)", [email, params.id, nowIso()]);
      await audit(env, user.id, "staff.alias", "user", params.id, `alias ${email}`);
      return json({ ok: true });
    },
  },
  {
    method: "DELETE",
    path: "/api/staff/:id/aliases/:email",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_staff"))) return fail("forbidden", 403);
      const email = decodeURIComponent(String(params.email || "")).toLowerCase();
      await exec(env, "DELETE FROM login_aliases WHERE lower(email) = ? AND user_id = ?", [email, params.id]);
      await audit(env, user.id, "staff.alias_remove", "user", params.id, `alias ${email} removed`);
      return json({ ok: true });
    },
  },
  {
    method: "DELETE",
    path: "/api/staff/:id",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_staff"))) return fail("forbidden", 403);
      if (params.id === user.id) return fail("cannot_delete_self");
      const target = await one<any>(env, "SELECT role FROM users WHERE id = ?", [params.id]);
      if (target?.role === "owner") return fail("cannot_delete_owner");
      await run(env, [
        { sql: "UPDATE users SET manager_id = NULL WHERE manager_id = ?", params: [params.id] },
        { sql: "UPDATE contacts SET owner_id = NULL WHERE owner_id = ?", params: [params.id] },
        { sql: "UPDATE deals SET owner_id = NULL WHERE owner_id = ?", params: [params.id] },
        { sql: "UPDATE tasks SET assignee_id = NULL WHERE assignee_id = ?", params: [params.id] },
        { sql: "DELETE FROM sessions WHERE user_id = ?", params: [params.id] },
        { sql: "DELETE FROM users WHERE id = ?", params: [params.id] },
      ]);
      return json({ ok: true });
    },
  },
  {
    method: "POST",
    path: "/api/teams",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_staff"))) return fail("forbidden", 403);
      if (!String(body?.name || "").trim()) return fail("name_required");
      const id = uid("team");
      await exec(env, "INSERT INTO teams (id,name,name_ar,lead_id,focus,created_at) VALUES (?,?,?,?,?,?)", [
        id, body.name, body.name_ar || "", body.lead_id || null, body.focus || "", nowIso(),
      ]);
      return json({ id });
    },
  },
  {
    method: "PATCH",
    path: "/api/teams/:id",
    handler: async ({ env, user, params, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_staff"))) return fail("forbidden", 403);
      const fields: string[] = [];
      const values: unknown[] = [];
      for (const key of ["name", "name_ar", "lead_id", "focus"]) {
        if (body?.[key] !== undefined) { fields.push(`${key} = ?`); values.push(body[key]); }
      }
      if (!fields.length) return fail("nothing_to_update");
      values.push(params.id);
      await exec(env, `UPDATE teams SET ${fields.join(", ")} WHERE id = ?`, values);
      return json({ ok: true });
    },
  },
  {
    method: "DELETE",
    path: "/api/teams/:id",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_staff"))) return fail("forbidden", 403);
      await run(env, [
        { sql: "UPDATE users SET team_id = NULL WHERE team_id = ?", params: [params.id] },
        { sql: "DELETE FROM teams WHERE id = ?", params: [params.id] },
      ]);
      return json({ ok: true });
    },
  },
  {
    method: "PATCH",
    path: "/api/roles/:role",
    handler: async ({ env, user, params, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_staff"))) return fail("forbidden", 403);
      if (params.role === "owner" && user.role !== "owner" && user.role !== "admin") return fail("forbidden", 403);
      const settings = await getSettings(env);
      const map = JSON.parse(settings.role_permissions || "{}");
      if (!map[params.role]) return fail("unknown_role", 404);
      map[params.role] = Array.isArray(body?.permissions) ? body.permissions : map[params.role];
      await exec(env, "UPDATE settings SET value = ? WHERE key = 'role_permissions'", [JSON.stringify(map)]);
      return json({ ok: true, permissions: map });
    },
  },
  // ── profile ──────────────────────────────────────────────────────────────
  {
    // His own account, edited by him: the address is the login, so it stays
    // unique across the workspace and cannot be taken by a second account.
    method: "PATCH",
    path: "/api/profile",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      const fields: string[] = [];
      const values: unknown[] = [];
      for (const key of ["name", "name_ar", "phone"]) {
        if (body?.[key] !== undefined) { fields.push(`${key} = ?`); values.push(body[key]); }
      }
      if (body?.email !== undefined) {
        const email = String(body.email || "").trim().toLowerCase();
        if (!email || !email.includes("@")) return fail("email_invalid");
        const clash = await one<any>(env, "SELECT id FROM users WHERE lower(email) = ? AND id <> ?", [email, user.id]);
        if (clash) return fail("email_taken", 409);
        fields.push("email = ?");
        values.push(email);
      }
      if (!fields.length) return fail("nothing_to_update");
      values.push(user.id);
      await exec(env, `UPDATE users SET ${fields.join(", ")} WHERE id = ?`, values);
      await audit(env, user.id, "profile.update", "user", user.id, fields.join(", "));
      return json({ ok: true });
    },
  },
  {
    method: "GET",
    path: "/api/profile",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      const [me, team, manager, stats, deals, activity, tasks] = await Promise.all([
        one<any>(env, "SELECT * FROM users WHERE id = ?", [user.id]),
        user.team_id ? one<any>(env, "SELECT * FROM teams WHERE id = ?", [user.team_id]) : null,
        user.manager_id ? one<any>(env, "SELECT id,name,name_ar,title,title_ar,hue FROM users WHERE id = ?", [user.manager_id]) : null,
        one<any>(env, `SELECT
            (SELECT COUNT(*) FROM deals WHERE owner_id = ? AND stage_id = 'won') AS won_count,
            (SELECT COALESCE(SUM(value),0) FROM deals WHERE owner_id = ? AND stage_id = 'won') AS won_value,
            (SELECT COALESCE(SUM(value),0) FROM deals WHERE owner_id = ? AND stage_id NOT IN ('won','lost')) AS pipeline_value,
            (SELECT COUNT(*) FROM deals WHERE owner_id = ? AND stage_id NOT IN ('won','lost')) AS open_deals,
            (SELECT COUNT(*) FROM contacts WHERE owner_id = ?) AS contacts_owned,
            (SELECT COUNT(*) FROM tasks WHERE assignee_id = ? AND status = 'open') AS tasks_open,
            (SELECT COUNT(*) FROM tasks WHERE assignee_id = ? AND status = 'done') AS tasks_done,
            (SELECT COUNT(*) FROM conversations WHERE assignee_id = ? AND unread > 0) AS unread`,
          [user.id, user.id, user.id, user.id, user.id, user.id, user.id, user.id]),
        all(env, `SELECT d.*, m.name AS company_name FROM deals d LEFT JOIN companies m ON m.id = d.company_id
                  WHERE d.owner_id = ? AND d.deleted_at IS NULL ORDER BY d.updated_at DESC LIMIT 8`, [user.id]),
        all(env, `SELECT a.*, u.name AS actor_name, u.hue AS actor_hue FROM activity a LEFT JOIN users u ON u.id = a.actor_id
                  WHERE a.actor_id = ? ORDER BY a.created_at DESC LIMIT 10`, [user.id]),
        all(env, `SELECT t.*, c.name AS contact_name FROM tasks t LEFT JOIN contacts c ON c.id = t.contact_id
                  WHERE t.assignee_id = ? AND t.status = 'open' AND t.deleted_at IS NULL ORDER BY t.due_date LIMIT 6`, [user.id]),
      ]);
      const perms = await permissionsFor(env, user.role);
      const attainment = me?.quota_monthly > 0 ? Math.round(((stats.won_value || 0) / me.quota_monthly) * 100) : null;
      return json({ me: { ...me, permissions: perms }, team, manager, stats: { ...stats, attainment }, deals, activity, tasks });
    },
  },
  // ── settings ─────────────────────────────────────────────────────────────
  {
    method: "GET",
    path: "/api/settings",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      const settings = await getSettings(env);
      return json({ settings: redactSettings(settings) });
    },
  },
  {
    method: "PATCH",
    path: "/api/settings",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_settings"))) return fail("forbidden", 403);
      const allowed = [
        "workspace_name", "workspace_plan", "currency", "timezone", "default_locale",
        "storefront_name", "storefront_tagline", "storefront_accent", "storefront_whatsapp",
        "storefront_currency", "storefront_products", "virustotal_key", "audit_retention_days",
        "receipt_logo", "receipt_cashier", "receipt_shift", "receipt_footer", "receipt_shop", "receipt_phone",
        "receipt_title_ar", "receipt_title_en", "receipt_tagline", "receipt_show_name", "receipt_show_name_en", "invoice_tax_rate",
      ];
      const statements: Stmt[] = [];
      for (const key of allowed) {
        if (body?.[key] !== undefined) {
          statements.push({ sql: "INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)", params: [key, String(body[key])] });
        }
      }
      if (!statements.length) return fail("nothing_to_update");
      await run(env, statements);
      return json({ ok: true });
    },
  },
  // ── orders (from connected websites) ─────────────────────────────────────
  {
    method: "GET",
    path: "/api/orders",
    handler: async ({ env, user, query }) => {
      requireUser({ env, user } as Ctx);
      const status = query.get("status") || "";
      const params: unknown[] = [];
      let clause = "o.deleted_at IS NULL";
      if (status) { clause = "o.status = ? AND o.deleted_at IS NULL"; params.push(status); }
      const rows = await all(env, `SELECT o.*, c.name AS contact_name,
          (SELECT COALESCE(json_group_array(json_object('name', oi.description, 'qty', oi.qty, 'price', oi.unit_price, 'variant', oi.variant)), json('[]'))
             FROM order_items oi WHERE oi.order_id = o.id) AS items_json
        FROM orders o
        LEFT JOIN contacts c ON c.id = o.contact_id WHERE ${clause} ORDER BY o.created_at DESC LIMIT 200`, params);
      const counts = await one<any>(env, `SELECT COUNT(*) AS total,
          SUM(CASE WHEN status = 'new' THEN 1 ELSE 0 END) AS new_count,
          SUM(CASE WHEN status = 'processing' THEN 1 ELSE 0 END) AS processing,
          SUM(CASE WHEN status = 'fulfilled' THEN 1 ELSE 0 END) AS fulfilled,
          COALESCE(SUM(CASE WHEN status != 'cancelled' THEN total ELSE 0 END),0) AS revenue
          FROM orders WHERE deleted_at IS NULL`);
      return json({ rows, counts });
    },
  },
  {
    method: "PATCH",
    path: "/api/orders/:id",
    handler: async ({ env, user, params, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "edit_records"))) return fail("forbidden", 403);
      if (!body?.status) return fail("status_required");
      const order = await one<any>(env, "SELECT number, status, stock_returned_at FROM orders WHERE id = ? AND deleted_at IS NULL", [params.id]);
      if (!order) return fail("not_found", 404);
      const next = String(body.status);
      const holding = !order.stock_returned_at;
      const orderMoves = async () => {
        const rows = await all<any>(env, "SELECT product_id, qty, variant FROM order_items WHERE order_id = ? AND product_id IS NOT NULL", [params.id]);
        return rows.filter((row) => Number(row.qty) > 0)
          .map((row) => ({ id: String(row.product_id), qty: Number(row.qty), variant: row.variant }));
      };
      if (next === "cancelled" && holding) {
        const back = await orderMoves();
        await run(env, [
          ...(await stockMoves(env, back, 1)),
          { sql: "UPDATE orders SET status = ?, stock_returned_at = ? WHERE id = ?", params: [next, nowIso(), params.id] },
        ]);
        if (back.length) await audit(env, user.id, "order.stock", "order", params.id, `${order.number}: cancelled, ${back.length} stock line(s) returned`);
      } else if (next !== "cancelled" && !holding) {
        const again = await orderMoves();
        await run(env, [
          ...(await stockMoves(env, again, -1)),
          { sql: "UPDATE orders SET status = ?, stock_returned_at = NULL WHERE id = ?", params: [next, params.id] },
        ]);
        if (again.length) await audit(env, user.id, "order.stock", "order", params.id, `${order.number}: reopened, ${again.length} stock line(s) taken`);
      } else {
        await exec(env, "UPDATE orders SET status = ? WHERE id = ? AND deleted_at IS NULL", [next, params.id]);
      }
      return json({ ok: true });
    },
  },
  {
    method: "DELETE",
    path: "/api/orders/:id",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "delete_records"))) return fail("forbidden", 403);
      const order = await one<any>(env, "SELECT number, stock_returned_at FROM orders WHERE id = ? AND deleted_at IS NULL", [params.id]);
      if (!order) return fail("not_found", 404);
      if (!order.stock_returned_at) {
        const rows = await all<any>(env, "SELECT product_id, qty, variant FROM order_items WHERE order_id = ? AND product_id IS NOT NULL", [params.id]);
        const back = rows.filter((row) => Number(row.qty) > 0)
          .map((row) => ({ id: String(row.product_id), qty: Number(row.qty), variant: row.variant }));
        await run(env, [
          ...(await stockMoves(env, back, 1)),
          { sql: "UPDATE orders SET stock_returned_at = ? WHERE id = ?", params: [nowIso(), params.id] },
        ]);
        if (back.length) await audit(env, user.id, "order.stock", "order", params.id, `${order.number}: deleted, ${back.length} stock line(s) returned`);
      }
      await exec(env, "UPDATE orders SET deleted_at = ?, deleted_by = ? WHERE id = ?", [nowIso(), user.id, params.id]);
      return json({ ok: true });
    },
  },
  {
    method: "POST",
    path: "/api/settings/storefront/key",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_settings"))) return fail("forbidden", 403);
      const key = `nx_${crypto.randomUUID().replace(/-/g, "")}`;
      await exec(env, "INSERT OR REPLACE INTO settings (key, value) VALUES ('storefront_api_key', ?)", [key]);
      return json({ key });
    },
  },
  // ── public API for a client's website ────────────────────────────────────
  {
    method: "GET",
    path: "/api/public/storefront",
    handler: async ({ env }) => {
      const settings = await getSettings(env);
      let publicKey = settings.storefront_public_key;
      if (!publicKey) {
        publicKey = `nxpk_${crypto.randomUUID().replace(/-/g, "")}`;
        await exec(env, "INSERT OR REPLACE INTO settings (key, value) VALUES ('storefront_public_key', ?)", [publicKey]);
      }
      // The catalogue is the inventory: only active items with stock left are
      // published. A workspace that has not added any products yet keeps showing
      // the legacy list from Settings so nothing goes blank.
      const inventory = await all<any>(
        env,
        `SELECT id, code, name, name_ar, category, description, description_ar, price, stock, sizes, size_stock, colours, photos
           FROM products WHERE deleted_at IS NULL AND active = 1 AND stock > 0
          ORDER BY created_at DESC LIMIT 200`
      );
      const products = inventory.length
        ? inventory.map((p) => ({
            id: p.id,
            code: p.code,
            name: p.name,
            name_ar: p.name_ar,
            price: Number(p.price || 0),
            desc: p.description || "",
            desc_ar: p.description_ar || "",
            category: p.category || "",
            stock: Number(p.stock || 0),
            sizes: JSON.parse(p.sizes || "[]"),
            size_stock: JSON.parse(p.size_stock || "{}"),
            colours: JSON.parse(p.colours || "[]"),
            photos: JSON.parse(p.photos || "[]"),
          }))
        : JSON.parse(settings.storefront_products || "[]");
      return json({
        name: settings.storefront_name,
        tagline: settings.storefront_tagline,
        accent: settings.storefront_accent,
        whatsapp: settings.storefront_whatsapp,
        currency: settings.storefront_currency,
        source: inventory.length ? "inventory" : "settings",
        products,
        public_key: publicKey,
      });
    },
  },
  {
    method: "POST",
    path: "/api/public/orders",
    handler: async ({ env, req, body }) => {
      const limit = await rateLimit(env, `storefront-order:${clientIp(req)}`, 20, 600);
      if (!limit.allowed) return json({ error: "too_many_requests", retry_after: limit.retry_after }, 429);
      const settings = await getSettings(env);
      const accepted = [settings.storefront_api_key, settings.storefront_public_key].filter(Boolean);
      const provided = req.headers.get("x-nexora-key") || body?.key || "";
      if (!accepted.length) return fail("storefront_key_not_set", 403);
      if (!accepted.includes(provided)) return fail("invalid_key", 401);
      const items: any[] = Array.isArray(body?.items) ? body.items : [];
      if (!items.length) return fail("items_required");
      const customerName = String(body?.customer?.name || "").trim();
      const email = String(body?.customer?.email || "").trim().toLowerCase();
      if (!customerName || !email) return fail("customer_required");
      let contact = await one<any>(env, "SELECT id FROM contacts WHERE lower(email) = ? AND deleted_at IS NULL", [email]);
      const statements: Stmt[] = [];
      let contactId = contact?.id;
      if (!contactId) {
        contactId = uid("con");
        statements.push({
          sql: `INSERT INTO contacts (id,name,email,phone,relationship,source,tags,notes,last_activity_at,created_at,updated_at,is_demo)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,0)`,
          params: [contactId, customerName, email, body?.customer?.phone || "", "prospect", "Storefront", "", "", nowIso(), nowIso(), nowIso()],
        });
      }
      // Every line that names a product moves stock. A line asking for more than
      // is on hand is refused before anything is written, so a storefront never
      // sells an item twice.
      const storefrontMoves: { id: string; qty: number; code: string; sizeStock: Record<string, number>; key?: string }[] = [];
      for (const item of items) {
        const productId = String(item?.product_id || "");
        if (!productId) continue;
        const product = await one<any>(env, "SELECT id, code, name, stock, size_stock FROM products WHERE id = ? AND deleted_at IS NULL", [productId]);
        if (!product) return fail("product_not_found", 409);
        const qty = Math.max(1, Math.trunc(Number(item?.qty || 1)));
        let sizeStock: Record<string, number> = {};
        try {
          sizeStock = JSON.parse(String(product.size_stock || "{}")) || {};
        } catch {
          sizeStock = {};
        }
        const wanted = String(item?.size || "").trim().toLowerCase();
        const key = wanted ? Object.keys(sizeStock).find((k) => k.toLowerCase() === wanted) : undefined;
        const available = key ? Number(sizeStock[key] || 0) : Number(product.stock || 0);
        if (available < qty) return json({ error: "out_of_stock", product: product.code, size: key || null, available }, 409);
        storefrontMoves.push({ id: productId, qty, code: product.code, sizeStock, key });
      }
      const total = items.reduce((s, i) => s + Number(i.qty || 1) * Number(i.price || 0), 0);
      const orderId = uid("ord");
      const number = `SO-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
      statements.push({
        sql: `INSERT INTO orders (id,number,contact_id,customer_name,customer_email,customer_phone,address,city,channel,total,currency,status,note,source,created_at,is_demo)
              VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)`,
        params: [orderId, number, contactId, customerName, email, body?.customer?.phone || "", body?.customer?.address || "",
          body?.customer?.city || "", body?.channel || "storefront", total, body?.currency || settings.storefront_currency,
          "new", body?.note || "", "website", nowIso()],
      });
      items.forEach((item: any, index: number) => {
        const variant = [item?.size, item?.colour].filter(Boolean).join(" / ");
        statements.push({
          sql: "INSERT INTO order_items (id,order_id,description,qty,unit_price,position,product_id,variant) VALUES (?,?,?,?,?,?,?,?)",
          params: [uid("oit"), orderId, String(item?.name || item?.description || "Item"), Number(item?.qty || 1),
            Number(item?.price || 0), index, item?.product_id ? String(item.product_id) : null, variant || null],
        });
      });
      for (const move of storefrontMoves) {
        if (move.key) {
          move.sizeStock[move.key] = Math.max(0, Number(move.sizeStock[move.key] || 0) - move.qty);
          statements.push({
            sql: "UPDATE products SET stock = stock - ?, size_stock = ?, updated_at = ? WHERE id = ? AND stock >= ?",
            params: [move.qty, JSON.stringify(move.sizeStock), nowIso(), move.id, move.qty],
          });
        } else {
          statements.push({
            sql: "UPDATE products SET stock = stock - ?, updated_at = ? WHERE id = ? AND stock >= ?",
            params: [move.qty, nowIso(), move.id, move.qty],
          });
        }
      }
      statements.push({
        sql: "INSERT INTO activity (id,actor_id,kind,subject,entity_type,entity_id,created_at) VALUES (?,?,?,?,?,?,?)",
        params: [uid("act"), null, "order", `new website order ${number} from ${customerName}`, "order", orderId, nowIso()],
      });
      await run(env, statements);
      await notify(env, null, "order", number, `${customerName} · ${settings.storefront_currency} ${total}`, "/orders");
      return json({ ok: true, order_number: number, total }, 201);
    },
  },
];
