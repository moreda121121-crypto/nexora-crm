p = 'worker/api5.ts'
s = open(p, encoding='utf-8').read()

# ---- barcode on create ----
old = '''  {
    method: "GET",
    path: "/api/products/next-code",'''
assert s.count(old) == 1
lookup = '''  {
    // A wedge scanner types whatever the label carries. Look that value up as a
    // barcode first, then as the item code, so a supplier barcode and our own
    // printed code both land on the right item.
    method: "GET",
    path: "/api/products/lookup",
    handler: async ({ env, user, query }) => {
      requireUser({ env, user } as Ctx);
      const code = String(query.get("code") || "").trim();
      if (!code) return fail("code_required");
      const row = await one<any>(
        env,
        `SELECT * FROM products WHERE deleted_at IS NULL AND (upper(barcode) = upper(?) OR upper(code) = upper(?))
         ORDER BY CASE WHEN upper(barcode) = upper(?) THEN 0 ELSE 1 END LIMIT 1`,
        [code, code, code]
      );
      if (!row) return json({ found: false }, 404);
      return json({ found: true, product: shape(row) });
    },
  },
  {
    method: "GET",
    path: "/api/products/next-code",'''
s = s.replace(old, lookup, 1)

old = '''      const id = uid("prd");
      const sizes = cleanSizes(body?.sizes);'''
assert s.count(old) == 1
s = s.replace(old, '''      const barcode = text(body?.barcode, 64);
      if (barcode) {
        const barcodeClash = await one<{ id: string }>(env, "SELECT id FROM products WHERE deleted_at IS NULL AND upper(barcode) = upper(?)", [barcode]);
        if (barcodeClash) return fail("barcode_taken", 409);
      }
      const id = uid("prd");
      const sizes = cleanSizes(body?.sizes);''', 1)

old = '''        `INSERT INTO products (id,code,name,name_ar,category,description,description_ar,price,cost,currency,stock,low_stock,sizes,size_stock,colours,photos,active,notes,created_at,updated_at,is_demo)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)`,
        [
          id, code, name, text(body?.name_ar, 160), text(body?.category, 80),'''
assert s.count(old) == 1
s = s.replace(old, '''        `INSERT INTO products (id,code,barcode,name,name_ar,category,description,description_ar,price,cost,currency,stock,low_stock,sizes,size_stock,colours,photos,active,notes,created_at,updated_at,is_demo)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)`,
        [
          id, code, barcode || null, name, text(body?.name_ar, 160), text(body?.category, 80),''', 1)
open(p, 'w', encoding='utf-8').write(s)
print('products barcode ok')

# ---- barcode on update: find the PATCH handler field list ----
s = open(p, encoding='utf-8').read()
marker = 'method: "PATCH",\n    path: "/api/products/:id",'
idx = s.find(marker)
print('patch handler at', idx)
print(s[idx:idx + 1200])
