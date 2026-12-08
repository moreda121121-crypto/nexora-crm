// NEXORA CRM — inventory: products, automatic item codes, stock, storefront catalogue
import type { Env, Stmt } from "./db";
import { all, can, exec, fail, json, nowIso, one, requireUser, uid, type Ctx, type Route } from "./api";
import { audit } from "./integrations";

const MAX_PHOTOS = 4;
const MAX_PHOTO_CHARS = 420_000; // ~300 KB of image once base64-decoded

const safeJson = <T,>(value: unknown, fallback: T): T => {
  if (Array.isArray(value)) return value as unknown as T;
  if (typeof value !== "string" || !value.trim()) return fallback;
  try {
    const parsed = JSON.parse(value);
    return (parsed ?? fallback) as T;
  } catch {
    return fallback;
  }
};

const text = (value: unknown, max = 240) => String(value ?? "").trim().slice(0, max);
const num = (value: unknown, fallback = 0) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};
const whole = (value: unknown, fallback = 0) => Math.max(0, Math.trunc(num(value, fallback)));

const shape = (row: any) => {
  if (!row) return row;
  return {
    ...row,
    price: num(row.price),
    cost: num(row.cost),
    stock: num(row.stock),
    low_stock: num(row.low_stock, 3),
    active: Number(row.active) === 1,
    sizes: safeJson<string[]>(row.sizes, []),
    colours: safeJson<any[]>(row.colours, []),
    photos: safeJson<string[]>(row.photos, []),
  };
};

// An item code is generated from a workspace prefix plus the next free number:
// NX-0001, NX-0002, ... Nobody types a code, and two items never share one.
async function nextCode(env: Env): Promise<string> {
  const row = await one<{ value: string }>(env, "SELECT value FROM settings WHERE key = 'product_code_prefix'");
  const prefix = (text(row?.value, 12) || "NX").toUpperCase().replace(/[^A-Z0-9]/g, "") || "NX";
  const rows = await all<{ code: string }>(env, "SELECT code FROM products WHERE code LIKE ?", [`${prefix}-%`]);
  const taken = new Set(rows.map((r) => String(r.code)));
  let highest = 0;
  for (const code of taken) {
    const match = /(\d+)\s*$/.exec(code);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  let n = highest + 1;
  let code = `${prefix}-${String(n).padStart(4, "0")}`;
  while (taken.has(code)) {
    n += 1;
    code = `${prefix}-${String(n).padStart(4, "0")}`;
  }
  return code;
}

function cleanPhotos(value: unknown): string[] {
  const rows = Array.isArray(value) ? value : [];
  return rows
    .map((p) => String(p ?? "").trim())
    .filter((p) => p.startsWith("data:image/") && p.length <= MAX_PHOTO_CHARS)
    .slice(0, MAX_PHOTOS);
}

function cleanColours(value: unknown): { name: string; name_ar: string; hex: string }[] {
  const rows = Array.isArray(value) ? value : [];
  return rows
    .map((c) => {
      if (typeof c === "string") {
        const [name, hex] = c.split(":").map((s) => s.trim());
        return { name: name || hex || "", name_ar: "", hex: /^#?[0-9a-fA-F]{3,8}$/.test(hex || "") ? (hex!.startsWith("#") ? hex! : `#${hex}`) : "#888888" };
      }
      const name = text(c?.name, 40);
      const hex = text(c?.hex, 9);
      return {
        name,
        name_ar: text(c?.name_ar, 40),
        hex: /^#?[0-9a-fA-F]{3,8}$/.test(hex) ? (hex.startsWith("#") ? hex : `#${hex}`) : "#888888",
      };
    })
    .filter((c) => c.name)
    .slice(0, 20);
}

function cleanSizes(value: unknown): string[] {
  const rows = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  return rows
    .map((s) => text(s, 16))
    .filter(Boolean)
    .slice(0, 30);
}

export const routes5: Route[] = [
  {
    method: "GET",
    path: "/api/products",
    handler: async ({ env, user, query }) => {
      requireUser({ env, user } as Ctx);
      const q = text(query.get("q"), 80).toLowerCase();
      const params: unknown[] = [];
      let clause = "deleted_at IS NULL";
      if (q) {
        clause += " AND (lower(name) LIKE ? OR lower(coalesce(name_ar,'')) LIKE ? OR lower(code) LIKE ? OR lower(coalesce(category,'')) LIKE ?)";
        const like = `%${q}%`;
        params.push(like, like, like, like);
      }
      const rows = await all(env, `SELECT * FROM products WHERE ${clause} ORDER BY created_at DESC LIMIT 300`, params);
      const counts = await one<any>(
        env,
        `SELECT COUNT(*) AS total,
            SUM(CASE WHEN active = 1 THEN 1 ELSE 0 END) AS active_count,
            SUM(CASE WHEN active = 1 AND stock <= low_stock THEN 1 ELSE 0 END) AS low_count,
            SUM(CASE WHEN active = 1 AND stock = 0 THEN 1 ELSE 0 END) AS out_count,
            COALESCE(SUM(stock), 0) AS units,
            COALESCE(SUM(stock * price), 0) AS retail_value
          FROM products WHERE deleted_at IS NULL`
      );
      return json({ rows: rows.map(shape), counts });
    },
  },
  {
    method: "GET",
    path: "/api/products/next-code",
    handler: async ({ env, user }) => {
      requireUser({ env, user } as Ctx);
      return json({ code: await nextCode(env) });
    },
  },
  {
    method: "POST",
    path: "/api/products",
    handler: async ({ env, user, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_products"))) return fail("forbidden", 403);
      const name = text(body?.name, 160);
      if (!name) return fail("name_required");
      const code = text(body?.code, 32).toUpperCase() || (await nextCode(env));
      const clash = await one<{ id: string }>(env, "SELECT id FROM products WHERE upper(code) = ?", [code]);
      if (clash) return fail("code_taken", 409);
      const id = uid("prd");
      await exec(
        env,
        `INSERT INTO products (id,code,name,name_ar,category,description,description_ar,price,cost,currency,stock,low_stock,sizes,colours,photos,active,notes,created_at,updated_at,is_demo)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)`,
        [
          id, code, name, text(body?.name_ar, 160), text(body?.category, 80),
          text(body?.description, 600), text(body?.description_ar, 600),
          Math.max(0, num(body?.price)), Math.max(0, num(body?.cost)), text(body?.currency, 8) || "EGP",
          whole(body?.stock), whole(body?.low_stock) || 3,
          JSON.stringify(cleanSizes(body?.sizes)), JSON.stringify(cleanColours(body?.colours)),
          JSON.stringify(cleanPhotos(body?.photos)), Number(body?.active) === 0 ? 0 : 1,
          text(body?.notes, 600), nowIso(), nowIso(),
        ]
      );
      await audit(env, user.id, "product.create", "product", id, `added ${code} ${name}`);
      const row = await one<any>(env, "SELECT * FROM products WHERE id = ?", [id]);
      return json({ product: shape(row) }, 201);
    },
  },
  {
    method: "GET",
    path: "/api/products/:id",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      const row = await one<any>(env, "SELECT * FROM products WHERE id = ? AND deleted_at IS NULL", [params.id]);
      if (!row) return fail("not_found", 404);
      return json({ product: shape(row) });
    },
  },
  {
    method: "PATCH",
    path: "/api/products/:id",
    handler: async ({ env, user, params, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_products"))) return fail("forbidden", 403);
      const existing = await one<any>(env, "SELECT * FROM products WHERE id = ? AND deleted_at IS NULL", [params.id]);
      if (!existing) return fail("not_found", 404);
      const fields: string[] = [];
      const values: unknown[] = [];
      const set = (column: string, value: unknown) => {
        fields.push(`${column} = ?`);
        values.push(value);
      };
      if (body?.name !== undefined) {
        const name = text(body.name, 160);
        if (!name) return fail("name_required");
        set("name", name);
      }
      if (body?.name_ar !== undefined) set("name_ar", text(body.name_ar, 160));
      if (body?.category !== undefined) set("category", text(body.category, 80));
      if (body?.description !== undefined) set("description", text(body.description, 600));
      if (body?.description_ar !== undefined) set("description_ar", text(body.description_ar, 600));
      if (body?.price !== undefined) set("price", Math.max(0, num(body.price)));
      if (body?.cost !== undefined) set("cost", Math.max(0, num(body.cost)));
      if (body?.currency !== undefined) set("currency", text(body.currency, 8) || "EGP");
      if (body?.stock !== undefined) set("stock", whole(body.stock));
      if (body?.low_stock !== undefined) set("low_stock", whole(body.low_stock));
      if (body?.sizes !== undefined) set("sizes", JSON.stringify(cleanSizes(body.sizes)));
      if (body?.colours !== undefined) set("colours", JSON.stringify(cleanColours(body.colours)));
      if (body?.photos !== undefined) set("photos", JSON.stringify(cleanPhotos(body.photos)));
      if (body?.active !== undefined) set("active", Number(body.active) === 0 ? 0 : 1);
      if (body?.notes !== undefined) set("notes", text(body.notes, 600));
      if (body?.code !== undefined) {
        const code = text(body.code, 32).toUpperCase();
        if (!code) return fail("code_required");
        const clash = await one<{ id: string }>(env, "SELECT id FROM products WHERE upper(code) = ? AND id != ?", [code, params.id]);
        if (clash) return fail("code_taken", 409);
        set("code", code);
      }
      if (!fields.length) return fail("nothing_to_update");
      set("updated_at", nowIso());
      values.push(params.id);
      await exec(env, `UPDATE products SET ${fields.join(", ")} WHERE id = ?`, values);
      const row = await one<any>(env, "SELECT * FROM products WHERE id = ?", [params.id]);
      return json({ product: shape(row) });
    },
  },
  {
    method: "POST",
    path: "/api/products/:id/stock",
    handler: async ({ env, user, params, body }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "manage_products"))) return fail("forbidden", 403);
      const row = await one<any>(env, "SELECT * FROM products WHERE id = ? AND deleted_at IS NULL", [params.id]);
      if (!row) return fail("not_found", 404);
      const before = num(row.stock);
      const next = body?.stock !== undefined ? whole(body.stock) : Math.max(0, before + Math.trunc(num(body?.delta)));
      await exec(env, "UPDATE products SET stock = ?, updated_at = ? WHERE id = ?", [next, nowIso(), params.id]);
      const delta = next - before;
      if (delta !== 0) {
        await audit(env, user.id, "product.stock", "product", params.id, `${row.code} stock ${before} -> ${next}`);
      }
      return json({ ok: true, stock: next, delta });
    },
  },
  {
    method: "DELETE",
    path: "/api/products/:id",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      if (!(await can(env, user, "delete_records"))) return fail("forbidden", 403);
      await exec(env, "UPDATE products SET deleted_at = ?, deleted_by = ? WHERE id = ?", [nowIso(), user.id, params.id]);
      return json({ ok: true });
    },
  },
];
