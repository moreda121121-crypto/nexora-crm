// NEXORA CRM — goods bought at a cost, and the cash drawer that money moves in.
//
// Two rules hold this file together:
//  * Stock is never just a count. A purchase brings stock in at a real unit
//    cost, and the product's cost becomes the weighted average of what the shop
//    actually paid, so "what did this cost me" has an answer.
//  * The drawer is the money that moved, per person, per day, in the three ways
//    this shop is paid. Nothing is copied into a balance that can drift: every
//    figure is the sum of the moves written down.
import type { Env, Stmt } from "./db";
import {
  all, can, exec, fail, json, nowIso, one, requireUser, run, uid, type Ctx, type Route,
} from "./api";
import { audit } from "./integrations";

export const PAY_METHODS = ["cash", "vodafone", "instapay"];
export const payMethod = (v: any) => (PAY_METHODS.includes(String(v)) ? String(v) : "cash");

// The shop's day is Cairo's day. A sale at 00:30 belongs to the new day even
// though the server clock is still on yesterday in UTC.
export const shopDay = (when?: string) => {
  const d = when ? new Date(when) : new Date();
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
};

// One drawer per person per day. A logout and a login the same day land on the
// same row, and a new day starts a new one at zero rather than inheriting cash
// somebody else counted yesterday.
export async function ensureDrawer(env: Env, userId: string, when?: string) {
  // A shift, not a calendar day: one open drawer per person. Closing a shift
  // leaves it closed for good, and the next sale or the next sign-in opens a
  // fresh one at zero with the next shift number.
  const open = await one<any>(env, "SELECT * FROM drawers WHERE user_id = ? AND closed_at IS NULL ORDER BY opened_at DESC", [userId]);
  if (open) return open;
  const last = await one<any>(env, "SELECT MAX(shift_no) AS n FROM drawers WHERE user_id = ?", [userId]);
  const shiftNo = Number(last?.n || 0) + 1;
  const id = uid("drw");
  await run(env, [{
    sql: "INSERT INTO drawers (id,user_id,day,opening_cash,opened_at,shift_no) VALUES (?,?,?,?,?,?)",
    params: [id, userId, shopDay(when), 0, nowIso(), shiftNo],
  }]);
  return one<any>(env, "SELECT * FROM drawers WHERE id = ?", [id]);
}

// The shift a person is looking at: the open one, or the last one they closed.
export async function currentDrawer(env: Env, userId: string) {
  const open = await one<any>(env, "SELECT * FROM drawers WHERE user_id = ? AND closed_at IS NULL ORDER BY opened_at DESC", [userId]);
  if (open) return { drawer: open, closed: false };
  const last = await one<any>(env, "SELECT * FROM drawers WHERE user_id = ? ORDER BY opened_at DESC LIMIT 1", [userId]);
  return { drawer: last, closed: !!last };
}

export async function drawerTotals(env: Env, drawerId: string) {
  const rows = await all<any>(
    env,
    "SELECT method, direction, COALESCE(SUM(amount),0) AS total FROM drawer_moves WHERE drawer_id = ? GROUP BY method, direction",
    [drawerId]
  );
  const out: Record<string, number> = { cash: 0, vodafone: 0, instapay: 0 };
  for (const row of rows) {
    const method = String(row.method || "cash");
    if (out[method] === undefined) out[method] = 0;
    out[method] += Number(row.direction) * Number(row.total || 0);
  }
  for (const key of Object.keys(out)) out[key] = Math.round(out[key] * 100) / 100;
  return out;
}

// A move is written by the route that caused it, in the same batch as the
// document, so money and paper can never disagree.
export function drawerMoveStmt(opts: {
  drawerId: string; userId: string; direction: 1 | -1; method: string; amount: number;
  referenceType: string; referenceId: string; note?: string;
}): Stmt {
  return {
    sql: "INSERT INTO drawer_moves (id,drawer_id,user_id,direction,method,amount,reference_type,reference_id,note,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
    params: [
      uid("drm"), opts.drawerId, opts.userId, opts.direction, opts.method,
      Math.round(Number(opts.amount) * 100) / 100, opts.referenceType, opts.referenceId, opts.note || "", nowIso(),
    ],
  };
}

type PurchaseLine = { product_id: string | null; description: string; qty: number; unit_cost: number; variant: string | null };

export const routes6: Route[] = [
  // ── the drawer ───────────────────────────────────────────────────────────
  {
    method: "GET",
    path: "/api/drawer",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      // Reading the drawer never opens a shift: after a close it has to read as
      // closed until somebody starts the next one.
      const { drawer, closed } = await currentDrawer(env, user.id);
      if (!drawer) return json({ drawer: null, closed: false, totals: { cash: 0, vodafone: 0, instapay: 0 }, moves: [] });
      const totals = await drawerTotals(env, drawer.id);
      const moves = await all<any>(env, `SELECT m.*, u.name AS user_name FROM drawer_moves m
          LEFT JOIN users u ON u.id = m.user_id
        WHERE m.drawer_id = ? ORDER BY m.created_at DESC LIMIT 200`, [drawer.id]);
      return json({ drawer, closed, totals, moves });
    },
  },
  {
    method: "POST",
    path: "/api/drawers/open",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_finance"))) return fail("forbidden", 403);
      const drawer = await ensureDrawer(env, user.id);
      await audit(env, user.id, "drawer.open", "drawer", drawer.id, `shift ${drawer.shift_no} opened`);
      return json({ ok: true, drawer });
    },
  },
  {
    // Money the owner puts in or takes out at the counter. Everything else in
    // the drawer comes from an invoice or a purchase, never from a typed total.
    method: "POST",
    path: "/api/drawer/moves",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_finance"))) return fail("forbidden", 403);
      const direction = Number(body?.direction) < 0 ? -1 : 1;
      const amount = Math.round(Number(body?.amount ?? 0) * 100) / 100;
      if (!Number.isFinite(amount) || amount <= 0) return fail("amount_required", 422);
      const method = payMethod(body?.method);
      const drawer = await ensureDrawer(env, user.id);
      await run(env, [drawerMoveStmt({
        drawerId: drawer.id, userId: user.id, direction, method, amount,
        referenceType: "manual", referenceId: "", note: String(body?.note ?? ""),
      })]);
      await audit(env, user.id, "drawer.move", "drawer", drawer.id, `${direction > 0 ? "in" : "out"} ${amount} ${method}`);
      const totals = await drawerTotals(env, drawer.id);
      return json({ ok: true, totals });
    },
  },
  {
    // A wrong entry has to be removable, or the drawer stops being true. Only
    // the owner does it, and the removal is written to the activity log.
    method: "DELETE",
    path: "/api/drawer/moves/:id",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      if (user.role !== "owner" && user.role !== "admin") return fail("owner_only", 403);
      const move = await one<any>(env, "SELECT * FROM drawer_moves WHERE id = ?", [params.id]);
      if (!move) return fail("not_found", 404);
      await exec(env, "DELETE FROM drawer_moves WHERE id = ?", [params.id]);
      await audit(env, user.id, "drawer.move_delete", "drawer", String(move.drawer_id), `${move.direction > 0 ? "in" : "out"} ${move.amount} ${move.method} removed`);
      return json({ ok: true, totals: await drawerTotals(env, String(move.drawer_id)) });
    },
  },
  {
    method: "GET",
    path: "/api/drawers",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "view_finance"))) return fail("forbidden", 403);
      const rows = await all<any>(env, `SELECT d.*, u.name AS user_name FROM drawers d
          LEFT JOIN users u ON u.id = d.user_id
        ORDER BY d.day DESC, d.opened_at DESC LIMIT 60`);
      const out = [];
      for (const row of rows) out.push({ ...row, totals: await drawerTotals(env, row.id) });
      return json({ rows: out });
    },
  },
  {
    method: "POST",
    path: "/api/drawers/:id/close",
    handler: async ({ env, user, params, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_finance"))) return fail("forbidden", 403);
      const drawer = await one<any>(env, "SELECT * FROM drawers WHERE id = ?", [params.id]);
      if (!drawer) return fail("not_found", 404);
      // A shift closes once. Pressing again finds it closed instead of counting
      // the same cash a second time.
      if (drawer.closed_at) return fail("shift_closed", 409);
      // Your own shift is yours to close. Somebody else's is a management act.
      if (String(drawer.user_id) !== String(user.id) && user.role !== "owner" && user.role !== "admin") {
        return fail("owner_only", 403);
      }
      // He cannot close without saying what he counted, in each of the three.
      const counted: Record<string, number> = {};
      for (const m of PAY_METHODS) {
        const raw = body?.counted ? body.counted[m] : undefined;
        if (raw === undefined || raw === null || raw === "" || !Number.isFinite(Number(raw)) || Number(raw) < 0) {
          return fail("count_required", 422);
        }
        counted[m] = Math.round(Number(raw) * 100) / 100;
      }
      const expected = await drawerTotals(env, drawer.id);
      const difference: Record<string, number> = {};
      for (const m of PAY_METHODS) difference[m] = Math.round((counted[m] - Number(expected[m] || 0)) * 100) / 100;
      await exec(env, "UPDATE drawers SET closed_at = ?, closed_by = ?, note = ?, counted_json = ?, expected_json = ? WHERE id = ?", [
        nowIso(), user.id, String(body?.note ?? drawer.note ?? ""), JSON.stringify(counted), JSON.stringify(expected), params.id,
      ]);
      await audit(env, user.id, "drawer.close", "drawer", params.id, `shift ${drawer.shift_no} closed`);
      return json({ ok: true, id: params.id, shift_no: drawer.shift_no, expected, counted, difference });
    },
  },
  {
    // A shift that never happened has to be removable, or a trial shift sits in
    // the shop's history for ever. Only the top level, and only while nothing
    // real is attached to it: a shift with payments in it is history, not a typo.
    method: "DELETE",
    path: "/api/drawers/:id",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      if (user.role !== "admin") return fail("owner_only", 403);
      const drawer = await one<any>(env, "SELECT * FROM drawers WHERE id = ?", [params.id]);
      if (!drawer) return fail("not_found", 404);
      const paid = await one<any>(env, "SELECT COUNT(*) AS n FROM invoice_payments WHERE drawer_id = ?", [params.id]);
      if (Number(paid?.n || 0) > 0) return fail("shift_has_payments", 409);
      await run(env, [
        { sql: "DELETE FROM drawer_moves WHERE drawer_id = ?", params: [params.id] },
        { sql: "DELETE FROM drawers WHERE id = ?", params: [params.id] },
      ]);
      await audit(env, user.id, "drawer.purge", "drawer", params.id, `shift ${drawer.shift_no} removed`);
      return json({ ok: true });
    },
  },
  {
    // One shift, as paper: who opened it, who closed it, what was sold in it,
    // what should be in the box and what the person actually counted.
    method: "GET",
    path: "/api/drawers/:id/report",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      const drawer = await one<any>(env, `SELECT d.*, o.name AS opened_by_name, c.name AS closed_by_name
        FROM drawers d LEFT JOIN users o ON o.id = d.user_id LEFT JOIN users c ON c.id = d.closed_by
        WHERE d.id = ?`, [params.id]);
      if (!drawer) return fail("not_found", 404);
      if (String(drawer.user_id) !== String(user.id) && user.role !== "owner" && user.role !== "admin") {
        return fail("owner_only", 403);
      }
      const totals = await drawerTotals(env, drawer.id);
      const moves = await all<any>(env, `SELECT m.*, u.name AS user_name FROM drawer_moves m
          LEFT JOIN users u ON u.id = m.user_id WHERE m.drawer_id = ? ORDER BY m.created_at`, [drawer.id]);
      const invoices = await all<any>(env, `SELECT p.id, p.amount, p.method, p.paid_at, p.created_by, u.name AS user_name,
          i.number, i.status
        FROM invoice_payments p LEFT JOIN invoices i ON i.id = p.invoice_id LEFT JOIN users u ON u.id = p.created_by
        WHERE p.drawer_id = ? ORDER BY p.paid_at`, [drawer.id]);
      const byMethod: Record<string, number> = { cash: 0, vodafone: 0, instapay: 0 };
      for (const row of invoices) {
        const m = String(row.method || "cash");
        byMethod[m] = Math.round((Number(byMethod[m] || 0) + Number(row.amount || 0)) * 100) / 100;
      }
      const sales = Math.round(invoices.reduce((sum: number, r: any) => sum + Number(r.amount || 0), 0) * 100) / 100;
      return json({
        drawer, totals,
        counted: JSON.parse(drawer.counted_json || "{}"),
        expected: JSON.parse(drawer.expected_json || "{}"),
        moves, invoices, byMethod, sales,
        invoiceCount: invoices.length,
      });
    },
  },
  {
    // A spreadsheet a shop can read: one row per invoice in the shift, then the
    // summary per method with expected, counted and the difference.
    method: "GET",
    path: "/api/drawers/:id/shift.xls",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      const drawer = await one<any>(env, `SELECT d.*, o.name AS opened_by_name, c.name AS closed_by_name
        FROM drawers d LEFT JOIN users o ON o.id = d.user_id LEFT JOIN users c ON c.id = d.closed_by
        WHERE d.id = ?`, [params.id]);
      if (!drawer) return fail("not_found", 404);
      if (String(drawer.user_id) !== String(user.id) && user.role !== "owner" && user.role !== "admin") {
        return fail("owner_only", 403);
      }
      const invoices = await all<any>(env, `SELECT p.amount, p.method, p.paid_at, u.name AS user_name, i.number
        FROM invoice_payments p LEFT JOIN invoices i ON i.id = p.invoice_id LEFT JOIN users u ON u.id = p.created_by
        WHERE p.drawer_id = ? ORDER BY p.paid_at`, [drawer.id]);
      const expected = JSON.parse(drawer.expected_json || "{}");
      const counted = JSON.parse(drawer.counted_json || "{}");
      const cell = (v: any) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;");
      const rows: string[] = [];
      rows.push(`<tr><td colspan="6"><b>تقرير وردية ${cell(drawer.shift_no)}</b></td></tr>`);
      rows.push(`<tr><td>فتحها</td><td>${cell(drawer.opened_by_name)}</td><td>${cell(drawer.opened_at)}</td></tr>`);
      rows.push(`<tr><td>قفلها</td><td>${cell(drawer.closed_by_name || "")}</td><td>${cell(drawer.closed_at || "")}</td></tr>`);
      rows.push(`<tr><td>عدد الفواتير</td><td>${invoices.length}</td><td></td></tr>`);
      rows.push("<tr><td></td><td></td><td></td></tr>");
      rows.push("<tr><td><b>فاتورة</b></td><td><b>التاريخ</b></td><td><b>الكاشير</b></td><td><b>الطريقة</b></td><td><b>المدفوع</b></td><td><b>الطريقة</b></td></tr>");
      for (const r of invoices) {
        rows.push(`<tr><td>${cell(r.number)}</td><td>${cell(r.paid_at)}</td><td>${cell(r.user_name)}</td><td>${cell(r.method)}</td><td>${cell(r.amount)}</td><td>${cell(r.amount)}</td></tr>`);
      }
      rows.push("<tr><td></td><td></td><td></td></tr>");
      rows.push("<tr><td><b>الطريقة</b></td><td><b>المتوقع</b></td><td><b>المعدود</b></td><td><b>الفرق</b></td></tr>");
      for (const m of PAY_METHODS) {
        const exp = Number(expected[m] || 0), cnt = Number(counted[m] || 0);
        rows.push(`<tr><td>${cell(m)}</td><td>${exp}</td><td>${cnt}</td><td>${Math.round((cnt - exp) * 100) / 100}</td></tr>`);
      }
      const html = `<html dir="rtl"><head><meta charset="utf-8"></head><body><table border="1">${rows.join("")}</table></body></html>`;
      return new Response(html, {
        status: 200,
        headers: {
          "content-type": "application/vnd.ms-excel; charset=utf-8",
          "content-disposition": `attachment; filename="shift-${drawer.shift_no || 1}.xls"`,
          "cache-control": "no-store",
        },
      });
    },
  },
  {
    // A clean start that does not lie about stock. Every invoice is removed and
    // every unit those invoices took out of the warehouse goes back first, so an
    // item's quantity reads as it did before any invoice touched it. The
    // catalogue - codes, prices, sizes, photos - is never touched, and neither
    // are customers, purchases or the people who sign in.
    //
    // One transaction: the stock goes back and the paper goes away together, or
    // neither happens, so nothing can be added back twice.
    method: "POST",
    path: "/api/admin/reset-invoices",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      if (user.role !== "admin") return fail("owner_only", 403);
      if (String(body?.confirm || "") !== "RESET") return fail("confirm_required", 422);

      const invoices = await all<any>(env, "SELECT id, number, stock_moved_at FROM invoices");
      const items = await all<any>(env, `SELECT i.invoice_id, i.product_id, i.variant, i.qty, i.description
        FROM invoice_items i JOIN invoices v ON v.id = i.invoice_id`);
      const products = await all<any>(env, "SELECT id, code, name, stock, size_stock FROM products");

      // What each product should gain back, from invoices that actually took it.
      const moved = new Set(invoices.filter((i) => i.stock_moved_at).map((i) => String(i.id)));
      const restore: Record<string, { qty: number; bySize: Record<string, number> }> = {};
      const orphans: any[] = [];
      for (const it of items) {
        if (!moved.has(String(it.invoice_id))) continue;
        if (!it.product_id) continue;
        const qty = Math.trunc(Number(it.qty || 0));
        if (qty <= 0) continue;
        const product = products.find((p) => String(p.id) === String(it.product_id));
        if (!product) { orphans.push({ invoice: it.invoice_id, description: it.description, qty }); continue; }
        const key = String(it.product_id);
        if (!restore[key]) restore[key] = { qty: 0, bySize: {} };
        restore[key].qty += qty;
        if (it.variant) restore[key].bySize[String(it.variant)] = (restore[key].bySize[String(it.variant)] || 0) + qty;
      }

      const report: any[] = [];
      const statements: Stmt[] = [];
      for (const p of products) {
        const add = restore[String(p.id)];
        const before = Number(p.stock || 0);
        const sizeStock = (() => { try { return JSON.parse(p.size_stock || "{}"); } catch { return {}; } })();
        const beforeSizes = { ...sizeStock };
        if (add) {
          for (const [size, qty] of Object.entries(add.bySize)) sizeStock[size] = Number(sizeStock[size] || 0) + Number(qty);
          const after = before + add.qty;
          statements.push({
            sql: "UPDATE products SET stock = ?, size_stock = ?, updated_at = ? WHERE id = ?",
            params: [after, JSON.stringify(sizeStock), nowIso(), p.id],
          });
          statements.push({
            sql: "INSERT INTO stock_movements (id,product_id,variant,qty,direction,reference_type,reference_id,note,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
            params: [uid("stm"), p.id, null, add.qty, 1, "invoice_reset", "", "returned from invoices before the reset", user.id, nowIso()],
          });
          report.push({ code: p.code, name: p.name, before, after, returned: add.qty, beforeSizes, afterSizes: sizeStock });
        } else {
          report.push({ code: p.code, name: p.name, before, after: before, returned: 0, beforeSizes, afterSizes: beforeSizes });
        }
      }

      // The paper goes with it: payments, their drawer lines, the lines, the invoices.
      statements.push({ sql: "DELETE FROM drawer_moves", params: [] });
      statements.push({ sql: "DELETE FROM invoice_payments", params: [] });
      statements.push({ sql: "DELETE FROM invoice_items", params: [] });
      statements.push({ sql: "DELETE FROM invoices", params: [] });
      statements.push({ sql: "DELETE FROM drawers", params: [] });
      await run(env, statements, true);
      await audit(env, user.id, "admin.reset_invoices", "invoice", "", `${invoices.length} invoices removed, stock returned`);
      return json({ ok: true, invoicesRemoved: invoices.length, orphans, products: report });
    },
  },
  // ── purchases: goods in, at what they cost ───────────────────────────────
  {
    method: "GET",
    path: "/api/purchases",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      // Purchases are the shop's buying and its cost prices: the counter never
      // sees them, only whoever sees the money.
      if (!(await can(env, user, "view_finance"))) return fail("forbidden", 403);
      const rows = await all<any>(env, `SELECT p.*, u.name AS user_name,
          (SELECT COUNT(*) FROM purchase_items i WHERE i.purchase_id = p.id) AS lines
        FROM purchase_invoices p LEFT JOIN users u ON u.id = p.created_by
        WHERE p.deleted_at IS NULL ORDER BY p.issue_date DESC, p.created_at DESC LIMIT 200`);
      return json({ rows });
    },
  },
  {
    method: "GET",
    path: "/api/purchases/:id",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "view_finance"))) return fail("forbidden", 403);
      const purchase = await one<any>(env, "SELECT * FROM purchase_invoices WHERE id = ?", [params.id]);
      if (!purchase) return fail("not_found", 404);
      const items = await all<any>(env, "SELECT * FROM purchase_items WHERE purchase_id = ? ORDER BY position", [params.id]);
      return json({ purchase, items });
    },
  },
  {
    method: "POST",
    path: "/api/purchases",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_products"))) return fail("forbidden", 403);
      const supplier = String(body?.supplier || "").trim();
      if (!supplier) return fail("supplier_required", 422);
      const raw: any[] = Array.isArray(body?.items) ? body.items : [];
      const lines: PurchaseLine[] = [];
      for (const it of raw) {
        const qty = Number(it?.qty ?? 0);
        const unit_cost = Number(it?.unit_cost ?? 0);
        const description = String(it?.description || "").trim();
        if (!description || !(qty > 0)) continue;
        lines.push({
          product_id: it?.product_id ? String(it.product_id) : null,
          description,
          qty,
          unit_cost: Number.isFinite(unit_cost) ? unit_cost : 0,
          variant: it?.variant ? String(it.variant) : null,
        });
      }
      if (!lines.length) return fail("items_required");
      const total = Math.round(lines.reduce((s, l) => s + l.qty * l.unit_cost, 0) * 100) / 100;
      const year = new Date().getFullYear();
      const seqKey = `purchase_seq_${year}`;
      await run(env, [{
        sql: `INSERT OR IGNORE INTO settings (key, value)
              VALUES (?, (SELECT COALESCE(MAX(CAST(SUBSTR(number, 10) AS INTEGER)), 1000) FROM purchase_invoices WHERE number LIKE ?))`,
        params: [seqKey, `PUR-${year}-%`],
      }]);
      const bumped = await one<any>(env, "SELECT value FROM settings WHERE key = ?", [seqKey]);
      const seq = Number(bumped?.value || 1000) + 1;
      const number = `PUR-${year}-${seq}`;
      const id = uid("pur");
      const issueDate = String(body?.issue_date || "").trim() || shopDay();
      const payNow = !!body?.pay_now;
      const method = payMethod(body?.payment_method);
      const statements: Stmt[] = [
        { sql: "UPDATE settings SET value = ? WHERE key = ?", params: [String(seq), seqKey] },
        {
          sql: `INSERT INTO purchase_invoices (id,number,supplier,supplier_phone,issue_date,currency,status,payment_method,total,paid,notes,created_by,created_at)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          params: [id, number, supplier, String(body?.supplier_phone || ""), issueDate, String(body?.currency || "EGP"),
            payNow ? "paid" : "unpaid", payNow ? method : null, total, payNow ? total : 0,
            String(body?.notes || ""), user.id, nowIso()],
        },
      ];
      lines.forEach((line, index) => {
        statements.push({
          sql: "INSERT INTO purchase_items (id,purchase_id,product_id,description,qty,unit_cost,position) VALUES (?,?,?,?,?,?,?)",
          params: [uid("pitem"), id, line.product_id, line.description, line.qty, line.unit_cost, index],
        });
      });
      // Stock in, at the cost that was actually paid. The product's cost becomes
      // the weighted average of everything bought so far, which is the number a
      // shop means by "cost".
      const ids = [...new Set(lines.filter((l) => l.product_id).map((l) => String(l.product_id)))];
      const products = ids.length
        ? await all<any>(env, `SELECT id, stock, cost, size_stock FROM products WHERE id IN (${ids.map(() => "?").join(",")})`, ids)
        : [];
      const byId = new Map(products.map((row) => [String(row.id), row]));
      for (const line of lines) {
        if (!line.product_id) continue;
        const product = byId.get(String(line.product_id));
        if (!product) continue;
        const oldStock = Math.max(0, Number(product.stock) || 0);
        const oldCost = Math.max(0, Number(product.cost) || 0);
        const newStock = oldStock + line.qty;
        const newCost = newStock > 0 ? Math.round(((oldStock * oldCost + line.qty * line.unit_cost) / newStock) * 100) / 100 : line.unit_cost;
        let sizeStock: Record<string, number> = {};
        try { sizeStock = JSON.parse(String(product.size_stock || "{}")) || {}; } catch { sizeStock = {}; }
        const wanted = line.variant ? String(line.variant).toLowerCase() : "";
        const key = wanted ? Object.keys(sizeStock).find((k) => k.toLowerCase() === wanted) : undefined;
        if (key) sizeStock[key] = Number(sizeStock[key] || 0) + line.qty;
        statements.push({
          sql: "UPDATE products SET stock = stock + ?, cost = ?, cost_updated_at = ?, size_stock = ?, updated_at = ? WHERE id = ?",
          params: [line.qty, newCost, nowIso(), JSON.stringify(sizeStock), nowIso(), line.product_id],
        });
        statements.push({
          sql: "INSERT INTO stock_movements (id,product_id,variant,qty,direction,reference_type,reference_id,note,created_by,created_at,unit_cost) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
          params: [uid("mov"), line.product_id, line.variant, Math.abs(line.qty), 1, "purchase", id, number, user.id, nowIso(), line.unit_cost],
        });
      }
      if (payNow && total > 0) {
        const drawer = await ensureDrawer(env, user.id);
        statements.push(drawerMoveStmt({
          drawerId: drawer.id, userId: user.id, direction: -1, method, amount: total,
          referenceType: "purchase", referenceId: id, note: number,
        }));
      }
      await run(env, statements);
      await audit(env, user.id, "purchase.create", "purchase", id, `${number}: ${lines.length} line(s), ${total}`);
      return json({ id, number, total });
    },
  },
  {
    method: "POST",
    path: "/api/purchases/:id/pay",
    handler: async ({ env, user, params, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "view_finance"))) return fail("forbidden", 403);
      const purchase = await one<any>(env, "SELECT * FROM purchase_invoices WHERE id = ? AND deleted_at IS NULL", [params.id]);
      if (!purchase) return fail("not_found", 404);
      const amount = Math.round(Number(body?.amount ?? 0) * 100) / 100;
      if (!Number.isFinite(amount) || amount <= 0) return fail("amount_required", 422);
      const method = payMethod(body?.method);
      const paid = Math.round((Number(purchase.paid || 0) + amount) * 100) / 100;
      const status = paid + 0.004 >= Number(purchase.total) ? "paid" : "partial";
      const drawer = await ensureDrawer(env, user.id);
      await run(env, [
        { sql: "UPDATE purchase_invoices SET paid = ?, status = ?, payment_method = ?, updated_at = ? WHERE id = ?", params: [paid, status, method, nowIso(), params.id] },
        drawerMoveStmt({
          drawerId: drawer.id, userId: user.id, direction: -1, method, amount,
          referenceType: "purchase", referenceId: params.id, note: purchase.number,
        }),
      ]);
      await audit(env, user.id, "purchase.pay", "purchase", params.id, `${purchase.number}: paid ${amount} ${method}`);
      return json({ ok: true, paid, status, totals: await drawerTotals(env, drawer.id) });
    },
  },
  {
    method: "DELETE",
    path: "/api/purchases/:id",
    handler: async ({ env, user, params, query }) => {
      requireUser({ env, user } as Ctx);
      if (user.role !== "owner" && user.role !== "admin") return fail("owner_only", 403);
      const purchase = await one<any>(env, "SELECT * FROM purchase_invoices WHERE id = ?", [params.id]);
      if (!purchase) return fail("not_found", 404);
      // ?hard=1 is the owner clearing a mistake out for good: the lines, the
      // header and any drawer line it wrote all go. Without it the record is
      // kept and only hidden, the way every other record in the app behaves.
      const hard = String(query?.get?.("hard") || "") === "1";
      if (hard) {
        await run(env, [
          { sql: "DELETE FROM purchase_items WHERE purchase_id = ?", params: [params.id] },
          { sql: "DELETE FROM drawer_moves WHERE reference_type = 'purchase' AND reference_id = ?", params: [params.id] },
          { sql: "DELETE FROM purchase_invoices WHERE id = ?", params: [params.id] },
        ]);
        await audit(env, user.id, "purchase.purge", "purchase", params.id, `${purchase.number} removed for good`);
        return json({ ok: true, purged: true });
      }
      await exec(env, "UPDATE purchase_invoices SET deleted_at = ?, deleted_by = ? WHERE id = ?", [nowIso(), user.id, params.id]);
      await audit(env, user.id, "purchase.delete", "purchase", params.id, `${purchase.number} deleted`);
      return json({ ok: true });
    },
  },
];
