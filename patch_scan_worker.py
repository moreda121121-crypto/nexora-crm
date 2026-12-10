import re

# ---------- 1. schema: barcode on products, stock movements table ----------
p = 'worker/db.ts'
s = open(p, encoding='utf-8').read()
anchor = '''    version: 9,
    name: "order_stock_returned",'''
assert s.count(anchor) == 1
migration = '''    version: 10,
    name: "barcode_and_stock_movements",
    statements: [
      "ALTER TABLE products ADD COLUMN barcode TEXT",
      `CREATE TABLE IF NOT EXISTS stock_movements (
        id TEXT PRIMARY KEY,
        product_id TEXT NOT NULL,
        variant TEXT,
        qty REAL NOT NULL,
        direction INTEGER NOT NULL,
        reference_type TEXT,
        reference_id TEXT,
        note TEXT,
        created_by TEXT,
        created_at TEXT NOT NULL
      )`,
      "CREATE INDEX IF NOT EXISTS idx_stock_movements_product ON stock_movements(product_id)",
      "CREATE INDEX IF NOT EXISTS idx_stock_movements_reference ON stock_movements(reference_id)",
    ],
  },
  {
    version: 9,
    name: "order_stock_returned",'''
s = s.replace(anchor, migration, 1)
open(p, 'w', encoding='utf-8').write(s)
print('migration ok')

# ---------- 2. products: barcode in the shape, and a lookup route ----------
p = 'worker/api5.ts'
s = open(p, encoding='utf-8').read()
old = '''    size_stock: safeJson<Record<string, number>>(row.size_stock, {}),'''
assert s.count(old) == 1
s = s.replace(old, '''    size_stock: safeJson<Record<string, number>>(row.size_stock, {}),
    barcode: row.barcode || "",''', 1)
open(p, 'w', encoding='utf-8').write(s)
print('shape ok')

# ---------- 3. invoices: record every stock move with the invoice as reference ----------
p = 'worker/api2.ts'
s = open(p, encoding='utf-8').read()
anchor = '''// Stock only ever moves for lines that point at a real product, and never below'''
assert s.count(anchor) == 1
helper = '''// Every stock move is written down with the document that caused it, so a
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

// Stock only ever moves for lines that point at a real product, and never below'''
s = s.replace(anchor, helper, 1)

# invoice create
old = '''        statements.push(...(await stockMoves(env, stockLines.map((l) => ({ id: l.product_id!, qty: l.qty, variant: l.variant })), -1)));'''
assert s.count(old) == 1
s = s.replace(old, '''        const taken = stockLines.map((l) => ({ id: l.product_id!, qty: l.qty, variant: l.variant }));
        statements.push(...(await stockMoves(env, taken, -1)));
        statements.push(...movementStmts(taken, -1, "invoice", id, user.id));''', 1)

# invoice patch: take
old = '''            ...(await stockMoves(env, moving.map((row) => ({ id: String(row.product_id), qty: Number(row.qty), variant: row.variant })), -1)),
            { sql: "UPDATE invoices SET stock_moved_at = ? WHERE id = ?", params: [nowIso(), params.id] },'''
assert s.count(old) == 1
s = s.replace(old, '''            ...(await stockMoves(env, moving.map((row) => ({ id: String(row.product_id), qty: Number(row.qty), variant: row.variant })), -1)),
            ...movementStmts(moving.map((row) => ({ id: String(row.product_id), qty: Number(row.qty), variant: row.variant })), -1, "invoice", params.id, user.id),
            { sql: "UPDATE invoices SET stock_moved_at = ? WHERE id = ?", params: [nowIso(), params.id] },''', 1)

# invoice patch: void returns
old = '''          ...(await stockMoves(env, moving.map((row) => ({ id: String(row.product_id), qty: Number(row.qty), variant: row.variant })), 1)),
          { sql: "UPDATE invoices SET stock_moved_at = NULL WHERE id = ?", params: [params.id] },'''
assert s.count(old) == 1
s = s.replace(old, '''          ...(await stockMoves(env, moving.map((row) => ({ id: String(row.product_id), qty: Number(row.qty), variant: row.variant })), 1)),
          ...movementStmts(moving.map((row) => ({ id: String(row.product_id), qty: Number(row.qty), variant: row.variant })), 1, "invoice", params.id, user.id),
          { sql: "UPDATE invoices SET stock_moved_at = NULL WHERE id = ?", params: [params.id] },''', 1)
open(p, 'w', encoding='utf-8').write(s)
print('invoice movements ok')
