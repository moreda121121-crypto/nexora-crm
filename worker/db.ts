// NEXORA CRM — Durable Object SQLite store.
// One instance ("global") holds the workspace database. Every API call funnels
// through it so writes are serialized and multi-statement batches are atomic.

export interface Env {
  DB: DurableObjectNamespace;
  ASSETS: Fetcher;
}

export type Stmt = { sql: string; params?: unknown[] };

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS teams (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, name_ar TEXT, lead_id TEXT, focus TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, name_ar TEXT, email TEXT NOT NULL UNIQUE,
    password_hash TEXT, role TEXT NOT NULL DEFAULT 'agent', title TEXT, title_ar TEXT,
    team_id TEXT, manager_id TEXT, quota_monthly REAL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active',
    phone TEXT, hue INTEGER DEFAULT 265, created_at TEXT NOT NULL, is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS companies (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, name_ar TEXT, industry TEXT, size TEXT, city TEXT, country TEXT,
    domain TEXT, phone TEXT, owner_id TEXT, notes TEXT, created_at TEXT NOT NULL, is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS contacts (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, name_ar TEXT, title TEXT, title_ar TEXT,
    company_id TEXT, email TEXT, phone TEXT, relationship TEXT NOT NULL DEFAULT 'prospect',
    owner_id TEXT, source TEXT, tags TEXT, notes TEXT, last_activity_at TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS leads (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, company_name TEXT, email TEXT, phone TEXT,
    source TEXT, status TEXT NOT NULL DEFAULT 'new', score INTEGER DEFAULT 0, owner_id TEXT,
    notes TEXT, created_at TEXT NOT NULL, is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS stages (
    id TEXT PRIMARY KEY, key TEXT NOT NULL, name_en TEXT NOT NULL, name_ar TEXT NOT NULL,
    position INTEGER NOT NULL, probability INTEGER NOT NULL DEFAULT 20, color TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS deals (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, company_id TEXT, contact_id TEXT, stage_id TEXT NOT NULL,
    value REAL NOT NULL DEFAULT 0, currency TEXT DEFAULT 'EGP', owner_id TEXT, expected_close TEXT,
    position INTEGER DEFAULT 0, notes TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    won_at TEXT, is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY, contact_id TEXT, channel TEXT NOT NULL DEFAULT 'whatsapp', subject TEXT,
    status TEXT NOT NULL DEFAULT 'open', unread INTEGER DEFAULT 0, assignee_id TEXT,
    last_message_at TEXT, last_message_preview TEXT, created_at TEXT NOT NULL, is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, direction TEXT NOT NULL, author_name TEXT,
    body TEXT NOT NULL, sent_at TEXT NOT NULL, is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, notes TEXT, due_date TEXT, priority TEXT DEFAULT 'normal',
    status TEXT DEFAULT 'open', contact_id TEXT, deal_id TEXT, assignee_id TEXT, created_by TEXT,
    created_at TEXT NOT NULL, completed_at TEXT, is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, type TEXT DEFAULT 'meeting', start_at TEXT NOT NULL,
    end_at TEXT, location TEXT, contact_id TEXT, owner_id TEXT, notes TEXT,
    created_at TEXT NOT NULL, is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS invoices (
    id TEXT PRIMARY KEY, number TEXT NOT NULL, contact_id TEXT, deal_id TEXT, issue_date TEXT NOT NULL,
    due_date TEXT, currency TEXT DEFAULT 'EGP', status TEXT DEFAULT 'draft', tax_rate REAL DEFAULT 14,
    discount REAL DEFAULT 0, notes TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS invoice_items (
    id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL, description TEXT NOT NULL, description_ar TEXT,
    qty REAL DEFAULT 1, unit_price REAL DEFAULT 0, position INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY, number TEXT NOT NULL, contact_id TEXT, customer_name TEXT NOT NULL,
    customer_email TEXT, customer_phone TEXT, address TEXT, city TEXT, channel TEXT DEFAULT 'storefront',
    total REAL NOT NULL DEFAULT 0, currency TEXT DEFAULT 'EGP', status TEXT NOT NULL DEFAULT 'new',
    items_json TEXT, note TEXT, source TEXT DEFAULT 'website', created_at TEXT NOT NULL, is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS activity (
    id TEXT PRIMARY KEY, actor_id TEXT, kind TEXT NOT NULL, subject TEXT, entity_type TEXT,
    entity_id TEXT, created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS attachments (
    id TEXT PRIMARY KEY, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, filename TEXT NOT NULL,
    mime TEXT, size INTEGER DEFAULT 0, data TEXT, uploaded_by TEXT, created_at TEXT NOT NULL, is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY, user_id TEXT, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT,
    link TEXT, read INTEGER DEFAULT 0, created_at TEXT NOT NULL, is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS audit (
    id TEXT PRIMARY KEY, actor_id TEXT, action TEXT NOT NULL, entity_type TEXT, entity_id TEXT,
    summary TEXT, created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS channels (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, external_id TEXT, status TEXT DEFAULT 'pending',
    config_json TEXT, created_at TEXT NOT NULL, is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS invites (
    id TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE, email TEXT NOT NULL, name TEXT, role TEXT DEFAULT 'agent',
    title TEXT, team_id TEXT, manager_id TEXT, invited_by TEXT, status TEXT DEFAULT 'pending',
    created_at TEXT NOT NULL, expires_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_contacts_rel ON contacts(relationship)`,
  `CREATE INDEX IF NOT EXISTS idx_contacts_owner ON contacts(owner_id)`,
  `CREATE INDEX IF NOT EXISTS idx_deals_stage ON deals(stage_id)`,
  `CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id)`,
  `CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_id)`,
  `CREATE INDEX IF NOT EXISTS idx_activity_created ON activity(created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_attachments_entity ON attachments(entity_type, entity_id)`,
  `CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read)`,
  `CREATE INDEX IF NOT EXISTS idx_audit_created ON audit(created_at)`,
];

const MIGRATIONS = [
  "ALTER TABLE companies ADD COLUMN name_ar TEXT",
  "ALTER TABLE contacts ADD COLUMN name_ar TEXT",
  "ALTER TABLE deals ADD COLUMN won_at TEXT",
  "ALTER TABLE users ADD COLUMN quota_monthly REAL DEFAULT 0",
  "ALTER TABLE invoices ADD COLUMN public_token TEXT",
  "ALTER TABLE users ADD COLUMN ics_token TEXT",
  "ALTER TABLE contacts ADD COLUMN wa_id TEXT",
  "ALTER TABLE contacts ADD COLUMN ig_id TEXT",
  "ALTER TABLE contacts ADD COLUMN fb_id TEXT",
  "ALTER TABLE conversations ADD COLUMN channel_ref TEXT",
];

export const DEFAULT_STAGES = [
  { key: "new", name_en: "New", name_ar: "جديد", position: 1, probability: 10, color: "#8B8798" },
  { key: "qualified", name_en: "Qualified", name_ar: "مؤهل", position: 2, probability: 30, color: "#5B7CFA" },
  { key: "proposal", name_en: "Proposal", name_ar: "عرض سعر", position: 3, probability: 55, color: "#8A5CF6" },
  { key: "negotiation", name_en: "Negotiation", name_ar: "تفاوض", position: 4, probability: 75, color: "#C0429E" },
  { key: "won", name_en: "Won", name_ar: "مكسب", position: 5, probability: 100, color: "#1F9D6B" },
  { key: "lost", name_en: "Lost", name_ar: "خسارة", position: 6, probability: 0, color: "#B4443C" },
];

export const DEFAULT_ROLE_PERMISSIONS: Record<string, string[]> = {
  owner: [
    "view_all", "edit_records", "delete_records", "manage_staff", "manage_settings",
    "manage_finance", "view_finance", "assign_records",
  ],
  admin: [
    "view_all", "edit_records", "delete_records", "manage_staff", "manage_finance",
    "view_finance", "assign_records",
  ],
  manager: ["view_all", "edit_records", "assign_records", "view_finance", "delete_records"],
  agent: ["edit_records"],
  viewer: [],
};

export class Database {
  ctx: DurableObjectState;

  constructor(ctx: DurableObjectState) {
    this.ctx = ctx;
    ctx.blockConcurrencyWhile(async () => {
      for (const stmt of SCHEMA) ctx.storage.sql.exec(stmt);
      for (const migration of MIGRATIONS) {
        try {
          ctx.storage.sql.exec(migration);
        } catch {
          /* column already present */
        }
      }
      const stageCount = ctx.storage.sql
        .exec("SELECT COUNT(*) AS n FROM stages")
        .one() as { n: number };
      if (!stageCount.n) {
        for (const s of DEFAULT_STAGES) {
          ctx.storage.sql.exec(
            "INSERT INTO stages (id, key, name_en, name_ar, position, probability, color) VALUES (?,?,?,?,?,?,?)",
            s.key, s.key, s.name_en, s.name_ar, s.position, s.probability, s.color
          );
        }
      }
      const perms = ctx.storage.sql
        .exec("SELECT value FROM settings WHERE key = 'role_permissions'")
        .toArray();
      if (!perms.length) {
        ctx.storage.sql.exec(
          "INSERT INTO settings (key, value) VALUES ('role_permissions', ?)",
          JSON.stringify(DEFAULT_ROLE_PERMISSIONS)
        );
      }
    });
  }

  async fetch(req: Request): Promise<Response> {
    if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
    let body: { statements: Stmt[]; transaction?: boolean };
    try {
      body = await req.json();
    } catch {
      return Response.json({ error: "bad_json" }, { status: 400 });
    }
    const statements = body.statements ?? [];
    try {
      const run = () =>
        statements.map((s) => {
          const cursor = this.ctx.storage.sql.exec(s.sql, ...(s.params ?? []));
          try {
            return cursor.toArray();
          } catch {
            return [];
          }
        });
      const results =
        body.transaction && statements.length > 1
          ? this.ctx.storage.transactionSync(run)
          : run();
      return Response.json({ results });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return Response.json({ error: "sql_error", message }, { status: 400 });
    }
  }
}
