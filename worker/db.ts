// NEXORA CRM — Durable Object SQLite store.
// One instance ("global") holds the workspace database. Every API call funnels
// through it so writes are serialized and multi-statement batches are atomic.
//
// Schema changes are versioned: each entry in MIGRATIONS runs once, is recorded
// in schema_migrations, and is wrapped in a transaction, so a future change can
// never wipe data. Fresh databases are created straight from SCHEMA_V2.

export interface Env {
  DB: DurableObjectNamespace;
  ASSETS: Fetcher;
  // Which place this request belongs to. Unset means the original workspace, so
  // every existing route and every existing row keeps behaving exactly as before.
  PLACE?: string;
  REGISTRY?: DurableObjectNamespace;
}

export type Stmt = { sql: string; params?: unknown[] };

// ── final schema (fresh databases) ─────────────────────────────────────────
const SCHEMA_V2 = [
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS teams (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_ar TEXT,
    lead_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    focus TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_ar TEXT,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT,
    role TEXT NOT NULL DEFAULT 'agent',
    title TEXT,
    title_ar TEXT,
    team_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
    manager_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    quota_monthly REAL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active',
    phone TEXT,
    hue INTEGER DEFAULT 265,
    created_at TEXT NOT NULL,
    last_login_at TEXT,
    ics_token TEXT,
    totp_secret TEXT,
    totp_enabled INTEGER DEFAULT 0,
    totp_confirmed_at TEXT,
    recovery_codes TEXT,
    is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    last_seen_at TEXT,
    user_agent TEXT,
    ip TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS backups (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    created_at TEXT NOT NULL,
    size_bytes INTEGER DEFAULT 0,
    tables_json TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS login_tickets (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    attempts INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS companies (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_ar TEXT,
    industry TEXT,
    size TEXT,
    city TEXT,
    country TEXT,
    domain TEXT,
    phone TEXT,
    owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    notes TEXT,
    created_at TEXT NOT NULL,
    deleted_at TEXT,
    deleted_by TEXT,
    is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS contacts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_ar TEXT,
    title TEXT,
    title_ar TEXT,
    company_id TEXT REFERENCES companies(id) ON DELETE SET NULL,
    email TEXT,
    phone TEXT,
    relationship TEXT NOT NULL DEFAULT 'prospect',
    owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    source TEXT,
    tags TEXT,
    notes TEXT,
    last_activity_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    wa_id TEXT,
    ig_id TEXT,
    fb_id TEXT,
    deleted_at TEXT,
    deleted_by TEXT,
    is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS leads (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    company_name TEXT,
    email TEXT,
    phone TEXT,
    source TEXT,
    status TEXT NOT NULL DEFAULT 'new',
    score INTEGER DEFAULT 0,
    owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    notes TEXT,
    created_at TEXT NOT NULL,
    deleted_at TEXT,
    deleted_by TEXT,
    is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS stages (
    id TEXT PRIMARY KEY,
    key TEXT NOT NULL,
    name_en TEXT NOT NULL,
    name_ar TEXT NOT NULL,
    position INTEGER NOT NULL,
    probability INTEGER NOT NULL DEFAULT 20,
    color TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS deals (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    company_id TEXT REFERENCES companies(id) ON DELETE SET NULL,
    contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
    stage_id TEXT NOT NULL REFERENCES stages(id) ON DELETE RESTRICT,
    value REAL NOT NULL DEFAULT 0,
    currency TEXT DEFAULT 'EGP',
    owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    expected_close TEXT,
    position INTEGER DEFAULT 0,
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    won_at TEXT,
    deleted_at TEXT,
    deleted_by TEXT,
    is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    contact_id TEXT REFERENCES contacts(id) ON DELETE CASCADE,
    channel TEXT NOT NULL DEFAULT 'whatsapp',
    subject TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    unread INTEGER DEFAULT 0,
    assignee_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    last_message_at TEXT,
    last_message_preview TEXT,
    channel_ref TEXT,
    created_at TEXT NOT NULL,
    deleted_at TEXT,
    deleted_by TEXT,
    is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    direction TEXT NOT NULL,
    author_name TEXT,
    body TEXT NOT NULL,
    sent_at TEXT NOT NULL,
    is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    notes TEXT,
    due_date TEXT,
    priority TEXT DEFAULT 'normal',
    status TEXT DEFAULT 'open',
    contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
    deal_id TEXT REFERENCES deals(id) ON DELETE SET NULL,
    assignee_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    completed_at TEXT,
    deleted_at TEXT,
    deleted_by TEXT,
    is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    type TEXT DEFAULT 'meeting',
    start_at TEXT NOT NULL,
    end_at TEXT,
    location TEXT,
    contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
    owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    notes TEXT,
    created_at TEXT NOT NULL,
    deleted_at TEXT,
    deleted_by TEXT,
    is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS invoices (
    id TEXT PRIMARY KEY,
    number TEXT NOT NULL,
    contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
    deal_id TEXT REFERENCES deals(id) ON DELETE SET NULL,
    issue_date TEXT NOT NULL,
    due_date TEXT,
    currency TEXT DEFAULT 'EGP',
    status TEXT DEFAULT 'draft',
    tax_rate REAL DEFAULT 14,
    discount REAL DEFAULT 0,
    notes TEXT,
    public_token TEXT,
    public_token_expires_at TEXT,
    stock_moved_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    deleted_by TEXT,
    is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS invoice_items (
    id TEXT PRIMARY KEY,
    invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    description TEXT NOT NULL,
    description_ar TEXT,
    qty REAL DEFAULT 1,
    unit_price REAL DEFAULT 0,
    position INTEGER DEFAULT 0,
    product_id TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    number TEXT NOT NULL,
    contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
    customer_name TEXT NOT NULL,
    customer_email TEXT,
    customer_phone TEXT,
    address TEXT,
    city TEXT,
    channel TEXT DEFAULT 'storefront',
    total REAL NOT NULL DEFAULT 0,
    currency TEXT DEFAULT 'EGP',
    status TEXT NOT NULL DEFAULT 'new',
    note TEXT,
    source TEXT DEFAULT 'website',
    created_at TEXT NOT NULL,
    deleted_at TEXT,
    deleted_by TEXT,
    is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS order_items (
    id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    description TEXT NOT NULL,
    qty REAL DEFAULT 1,
    unit_price REAL DEFAULT 0,
    position INTEGER DEFAULT 0,
    product_id TEXT,
    variant TEXT
  )`,
  // ── inventory: products carry their own code, stock and photos ──
  `CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    name_ar TEXT,
    category TEXT,
    description TEXT,
    description_ar TEXT,
    price REAL NOT NULL DEFAULT 0,
    cost REAL NOT NULL DEFAULT 0,
    currency TEXT DEFAULT 'EGP',
    stock INTEGER NOT NULL DEFAULT 0,
    low_stock INTEGER NOT NULL DEFAULT 3,
    sizes TEXT DEFAULT '[]',
    colours TEXT DEFAULT '[]',
    photos TEXT DEFAULT '[]',
    active INTEGER NOT NULL DEFAULT 1,
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT,
    deleted_at TEXT,
    deleted_by TEXT,
    is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS attachments (
    id TEXT PRIMARY KEY,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    filename TEXT NOT NULL,
    mime TEXT,
    size INTEGER DEFAULT 0,
    data TEXT,
    uploaded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    deleted_at TEXT,
    is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT,
    link TEXT,
    read INTEGER DEFAULT 0,
    created_at TEXT NOT NULL,
    is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS audit (
    id TEXT PRIMARY KEY,
    actor_id TEXT,
    action TEXT NOT NULL,
    entity_type TEXT,
    entity_id TEXT,
    summary TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS channels (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    external_id TEXT,
    status TEXT DEFAULT 'pending',
    config_json TEXT,
    created_at TEXT NOT NULL,
    is_demo INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS invites (
    id TEXT PRIMARY KEY,
    token TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL,
    name TEXT,
    role TEXT DEFAULT 'agent',
    title TEXT,
    team_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
    manager_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    invited_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    status TEXT DEFAULT 'pending',
    created_at TEXT NOT NULL,
    expires_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS activity (
    id TEXT PRIMARY KEY,
    actor_id TEXT,
    kind TEXT NOT NULL,
    subject TEXT,
    entity_type TEXT,
    entity_id TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS rate_limits (
    key TEXT PRIMARY KEY,
    count INTEGER NOT NULL DEFAULT 0,
    window_start TEXT NOT NULL,
    blocked_until TEXT
  )`,
  // ── indexes: the columns we actually filter and sort by ──
  `CREATE INDEX IF NOT EXISTS idx_contacts_relationship ON contacts(relationship, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_contacts_owner ON contacts(owner_id)`,
  `CREATE INDEX IF NOT EXISTS idx_contacts_company ON contacts(company_id)`,
  `CREATE INDEX IF NOT EXISTS idx_contacts_created ON contacts(created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_contacts_email ON contacts(email)`,
  `CREATE INDEX IF NOT EXISTS idx_contacts_phone ON contacts(phone)`,
  `CREATE INDEX IF NOT EXISTS idx_contacts_deleted ON contacts(deleted_at)`,
  `CREATE INDEX IF NOT EXISTS idx_companies_created ON companies(created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_leads_owner ON leads(owner_id)`,
  `CREATE INDEX IF NOT EXISTS idx_deals_stage ON deals(stage_id, position)`,
  `CREATE INDEX IF NOT EXISTS idx_deals_owner ON deals(owner_id)`,
  `CREATE INDEX IF NOT EXISTS idx_deals_company ON deals(company_id)`,
  `CREATE INDEX IF NOT EXISTS idx_deals_created ON deals(created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_deals_deleted ON deals(deleted_at)`,
  `CREATE INDEX IF NOT EXISTS idx_conversations_contact ON conversations(contact_id, last_message_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_conversations_last ON conversations(last_message_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, sent_at)`,
  `CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_id, status)`,
  `CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(due_date)`,
  `CREATE INDEX IF NOT EXISTS idx_tasks_contact ON tasks(contact_id)`,
  `CREATE INDEX IF NOT EXISTS idx_events_owner ON events(owner_id, start_at)`,
  `CREATE INDEX IF NOT EXISTS idx_events_start ON events(start_at)`,
  `CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices(status, issue_date DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_invoices_contact ON invoices(contact_id)`,
  `CREATE INDEX IF NOT EXISTS idx_invoices_created ON invoices(created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_invoices_token ON invoices(public_token)`,
  `CREATE INDEX IF NOT EXISTS idx_invoice_items_invoice ON invoice_items(invoice_id, position)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_contact ON orders(contact_id)`,
  `CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id, position)`,
  `CREATE INDEX IF NOT EXISTS idx_products_active ON products(active, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_products_code ON products(code)`,
  `CREATE INDEX IF NOT EXISTS idx_products_deleted ON products(deleted_at)`,
  `CREATE INDEX IF NOT EXISTS idx_attachments_entity ON attachments(entity_type, entity_id)`,
  `CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_audit_created ON audit(created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_activity_created ON activity(created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)`,
  `CREATE INDEX IF NOT EXISTS idx_users_token ON users(ics_token)`,
];

const LATEST_VERSION = 18;

// ── legacy tables (databases created before schema v2) ─────────────────────
export const LEGACY_COLUMNS: Record<string, string[]> = {
  users: ["id","name","name_ar","email","password_hash","role","title","title_ar","team_id","manager_id","quota_monthly","status","phone","hue","created_at","ics_token","is_demo"],
  teams: ["id","name","name_ar","lead_id","focus","created_at"],
  companies: ["id","name","name_ar","industry","size","city","country","domain","phone","owner_id","notes","created_at","is_demo"],
  contacts: ["id","name","name_ar","title","title_ar","company_id","email","phone","relationship","owner_id","source","tags","notes","last_activity_at","created_at","updated_at","wa_id","ig_id","fb_id","is_demo"],
  leads: ["id","name","company_name","email","phone","source","status","score","owner_id","notes","created_at","is_demo"],
  deals: ["id","title","company_id","contact_id","stage_id","value","currency","owner_id","expected_close","position","notes","created_at","updated_at","won_at","is_demo"],
  conversations: ["id","contact_id","channel","subject","status","unread","assignee_id","last_message_at","last_message_preview","channel_ref","created_at","is_demo"],
  messages: ["id","conversation_id","direction","author_name","body","sent_at","is_demo"],
  tasks: ["id","title","notes","due_date","priority","status","contact_id","deal_id","assignee_id","created_by","created_at","completed_at","is_demo"],
  events: ["id","title","type","start_at","end_at","location","contact_id","owner_id","notes","created_at","is_demo"],
  invoices: ["id","number","contact_id","deal_id","issue_date","due_date","currency","status","tax_rate","discount","notes","public_token","created_at","updated_at","is_demo"],
  invoice_items: ["id","invoice_id","description","description_ar","qty","unit_price","position","product_id"],
  orders: ["id","number","contact_id","customer_name","customer_email","customer_phone","address","city","channel","total","currency","status","items_json","note","source","created_at","is_demo"],
  sessions: ["token","user_id","created_at","expires_at"],
};

export const DEFAULT_STAGES = [
  { key: "new", name_en: "New", name_ar: "جديد", position: 1, probability: 10, color: "#8B8798" },
  { key: "qualified", name_en: "Qualified", name_ar: "مؤهل", position: 2, probability: 30, color: "#5B7CFA" },
  { key: "proposal", name_en: "Proposal", name_ar: "عرض سعر", position: 3, probability: 55, color: "#8A5CF6" },
  { key: "negotiation", name_en: "Negotiation", name_ar: "تفاوض", position: 4, probability: 75, color: "#C0429E" },
  { key: "won", name_en: "Won", name_ar: "مكسب", position: 5, probability: 100, color: "#1F9D6B" },
  { key: "lost", name_en: "Lost", name_ar: "خسارة", position: 6, probability: 0, color: "#B4443C" },
];

// Three levels, spelled out, because a shop only has three kinds of person in it:
// the technician who runs the software, the owner whose money it is, and whoever
// is standing at the counter. Everything the app enforces is derived from here.
//   admin  — the technical administrator: settings, people, deletion, hard
//            deletion, integrations, security, backups, and every financial view.
//   owner  — صاحب المكان: sees the whole business and its money and reports, can
//            change the shop's own settings, and is one of only two people who can
//            delete an invoice. Not user management, not the technical screens.
//   sales  — the counter: customers, invoices, the cashier and their own shift.
//            Takes payments, prints, and never sees settings, other shifts,
//            purchases, the accounts screens or a delete button.
export const DEFAULT_ROLE_PERMISSIONS: Record<string, string[]> = {
  admin: [
    "view_all", "edit_records", "delete_records", "manage_staff", "manage_settings", "manage_system",
    "manage_finance", "view_finance", "assign_records", "restore_records", "hard_delete",
    "manage_products",
  ],
  owner: [
    "view_all", "edit_records", "delete_records", "manage_settings",
    "manage_finance", "view_finance", "assign_records", "restore_records",
    "manage_products",
  ],
  sales: ["view_all", "edit_records", "manage_finance"],
  // Older workspaces may still carry these names. They map onto the three above
  // rather than existing as a fourth kind of person nobody can explain.
  manager: ["view_all", "edit_records", "manage_finance", "view_finance", "delete_records", "restore_records", "manage_products"],
  agent: ["view_all", "edit_records", "manage_finance"],
  viewer: ["view_all"],
};

// ── migrations ─────────────────────────────────────────────────────────────
type Migration = { version: number; name: string; statements: string[] };

const rebuild = (table: string, definition: string) => {
  const cols = LEGACY_COLUMNS[table];
  const list = cols.join(",");
  return [
    `CREATE TABLE ${table}__v2 (${definition})`,
    `INSERT INTO ${table}__v2 (${list}) SELECT ${list} FROM ${table}`,
    `DROP TABLE ${table}`,
    `ALTER TABLE ${table}__v2 RENAME TO ${table}`,
  ];
};

export const MIGRATIONS: Migration[] = [
  {
    // Who took the money. The receipt used to print a name typed into settings,
    // so every slip said the same thing no matter who was on the till. The
    // invoice now remembers the signed-in person who created it.
    version: 18,
    name: "invoice_cashier",
    statements: [
      "ALTER TABLE invoices ADD COLUMN created_by TEXT",
      "CREATE INDEX IF NOT EXISTS idx_invoices_created_by ON invoices(created_by)",
    ],
  },
  {
    // Closing a shift: a drawer now carries a shift number, what the person
    // counted, and what the system expected. One open drawer per person at a
    // time (the day index went away because a shop can run two shifts in a
    // day), and a closed one is never reopened.
    version: 17,
    name: "shift_close",
    // The drawer table is rebuilt rather than altered in place: the old build
    // had a one-row-per-person-per-day unique index, and a shop can run two
    // shifts in a day. One open drawer per person is the rule now.
    statements: [
      `CREATE TABLE IF NOT EXISTS drawers_v17 (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        day TEXT NOT NULL,
        opening_cash REAL NOT NULL DEFAULT 0,
        opened_at TEXT NOT NULL,
        closed_at TEXT,
        closed_by TEXT,
        note TEXT,
        shift_no INTEGER,
        counted_json TEXT,
        expected_json TEXT
      )`,
      `INSERT OR IGNORE INTO drawers_v17 (id,user_id,day,opening_cash,opened_at,closed_at,closed_by,note)
         SELECT id,user_id,day,opening_cash,opened_at,closed_at,closed_by,note FROM drawers`,
      "DROP INDEX IF EXISTS idx_drawers_user_day",
      "DROP TABLE IF EXISTS drawers",
      "ALTER TABLE drawers_v17 RENAME TO drawers",
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_drawers_open ON drawers(user_id) WHERE closed_at IS NULL",
      "UPDATE drawers SET shift_no = 1 WHERE shift_no IS NULL",
    ],
  },
  {
    // The three levels, written down once and enforced by the server: admin is
    // everything, people and the technical screens included; owner (المدير) runs
    // the business and its money but cannot manage people or reach the technical
    // screens; sales is the counter. An older workspace had merged the two top
    // levels together, so this replaces the stored map instead of adding to it:
    // a level that lost a power must actually lose it.
    version: 15,
    name: "three_levels_enforced",
    statements: [
      `UPDATE settings SET value = '{"admin":["view_all","edit_records","delete_records","manage_staff","manage_settings","manage_system","manage_finance","view_finance","assign_records","restore_records","hard_delete","manage_products"],"owner":["view_all","edit_records","delete_records","manage_settings","manage_finance","view_finance","assign_records","restore_records","manage_products"],"sales":["view_all","edit_records","manage_finance"],"manager":["view_all","edit_records","delete_records","manage_settings","manage_finance","view_finance","assign_records","restore_records","manage_products"],"agent":["view_all","edit_records","manage_finance"],"viewer":["view_all"]}' WHERE key = 'role_permissions'`,
    ],
  },
  {
    // A login is an address someone types, and people type the one they learnt.
    // Aliases let an account answer to more than one without a second account.
    version: 14,
    name: "login_aliases",
    statements: [
      `CREATE TABLE IF NOT EXISTS login_aliases (
        email TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`,
      // He has been typing admin@nexora.demo since the first day, so that
      // address keeps signing him into the same account.
      `INSERT OR IGNORE INTO login_aliases (email, user_id, created_at)
         SELECT 'admin@nexora.demo', id, datetime('now')
         FROM users WHERE role = 'owner' LIMIT 1`,
    ],
  },
  {
    // Three levels, written down where the server reads them: admin, owner
    // (صاحب المكان) and sales. The stored map is replaced rather than merged so
    // an older workspace gets the same rules as a new one, and the roles people
    // already have are renamed onto the three.
    version: 13,
    name: "three_permission_levels",
    // The three levels themselves live in DEFAULT_ROLE_PERMISSIONS, which the
    // boot step merges into every workspace, so the rules cannot drift between a
    // new database and an old one. This only puts the people onto the three:
    // whoever was a manager is an owner, and the two counter-level names become
    // sales, because a shop has three kinds of person in it and no fourth.
    statements: [
      "UPDATE users SET role = 'sales' WHERE role = 'agent'",
      "UPDATE users SET role = 'sales' WHERE role = 'viewer'",
      "UPDATE users SET role = 'owner' WHERE role = 'manager'",
    ],
  },
  {
    // What the goods cost, and where the cash actually is. A purchase invoice
    // brings stock in at a real unit cost, so the shop can say what it paid
    // rather than only what it sells for. The drawer is the money that moved
    // today, per user, in the three ways this shop takes money.
    version: 12,
    name: "cost_basis_purchases_and_drawer",
    statements: [
      "ALTER TABLE stock_movements ADD COLUMN unit_cost REAL DEFAULT 0",
      "ALTER TABLE products ADD COLUMN cost_updated_at TEXT",
      "ALTER TABLE invoices ADD COLUMN payment_method TEXT DEFAULT 'cash'",
      "ALTER TABLE invoice_payments ADD COLUMN drawer_id TEXT",
      `CREATE TABLE IF NOT EXISTS purchase_invoices (
        id TEXT PRIMARY KEY,
        number TEXT,
        supplier TEXT NOT NULL,
        supplier_phone TEXT,
        issue_date TEXT NOT NULL,
        currency TEXT DEFAULT 'EGP',
        status TEXT NOT NULL DEFAULT 'unpaid',
        payment_method TEXT,
        total REAL NOT NULL DEFAULT 0,
        paid REAL NOT NULL DEFAULT 0,
        notes TEXT,
        created_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT,
        deleted_at TEXT,
        deleted_by TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS purchase_items (
        id TEXT PRIMARY KEY,
        purchase_id TEXT NOT NULL,
        product_id TEXT,
        description TEXT NOT NULL,
        qty REAL NOT NULL,
        unit_cost REAL NOT NULL,
        position INTEGER NOT NULL DEFAULT 0
      )`,
      "CREATE INDEX IF NOT EXISTS idx_purchase_items_purchase ON purchase_items(purchase_id)",
      "CREATE INDEX IF NOT EXISTS idx_purchase_invoices_date ON purchase_invoices(issue_date DESC)",
      // One drawer per person per day: a logout and a login the same day must
      // land on the same drawer, and a new day must not inherit yesterday's cash.
      `CREATE TABLE IF NOT EXISTS drawers (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        day TEXT NOT NULL,
        opening_cash REAL NOT NULL DEFAULT 0,
        opened_at TEXT NOT NULL,
        closed_at TEXT,
        closed_by TEXT,
        note TEXT
      )`,
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_drawers_user_day ON drawers(user_id, day)",
      `CREATE TABLE IF NOT EXISTS drawer_moves (
        id TEXT PRIMARY KEY,
        drawer_id TEXT NOT NULL,
        user_id TEXT,
        direction INTEGER NOT NULL,
        method TEXT NOT NULL,
        amount REAL NOT NULL,
        reference_type TEXT,
        reference_id TEXT,
        note TEXT,
        created_at TEXT NOT NULL
      )`,
      "CREATE INDEX IF NOT EXISTS idx_drawer_moves_drawer ON drawer_moves(drawer_id)",
      "CREATE INDEX IF NOT EXISTS idx_drawer_moves_reference ON drawer_moves(reference_id)",
      // The owner's account gets his real address, so the only login that can
      // delete an invoice is a login he actually owns. It only happens while the
      // placeholder is still in place and nobody else holds the address.
      `UPDATE users SET email = 'morida12112000@gmail.com'
         WHERE role = 'owner' AND lower(email) = 'admin@nexora.demo'
           AND NOT EXISTS (SELECT 1 FROM users u2 WHERE lower(u2.email) = 'morida12112000@gmail.com')`,
    ],
  },
  {
    // Money in. المدفوع and المتبقي used to be a guess made from the status, so
    // the shop could not say when a payment came in or how much of it. Every
    // payment is now its own dated row and the two figures are its sum.
    version: 11,
    name: "invoice_payments",
    statements: [
      `CREATE TABLE IF NOT EXISTS invoice_payments (
        id TEXT PRIMARY KEY,
        invoice_id TEXT NOT NULL,
        amount REAL NOT NULL,
        paid_at TEXT NOT NULL,
        method TEXT,
        note TEXT,
        created_by TEXT,
        created_at TEXT NOT NULL
      )`,
      "CREATE INDEX IF NOT EXISTS idx_invoice_payments_invoice ON invoice_payments(invoice_id)",
    ],
  },
  {
    // Clothing shops count stock per size, not per item, and a sale line has to
    // say which size left the shelf.
    version: 10,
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
    name: "order_stock_returned",
    statements: [
      "ALTER TABLE orders ADD COLUMN stock_returned_at TEXT",
    ],
  },
  {
    version: 8,
    name: "size_stock_and_line_variant",
    statements: [
      "ALTER TABLE products ADD COLUMN size_stock TEXT DEFAULT '{}'",
      "ALTER TABLE invoice_items ADD COLUMN variant TEXT",
    ],
  },
  {
    version: 7,
    name: "invoice_line_products",
    statements: [
      "ALTER TABLE invoice_items ADD COLUMN product_id TEXT",
      "ALTER TABLE invoices ADD COLUMN stock_moved_at TEXT",
      "CREATE INDEX IF NOT EXISTS idx_invoice_items_product ON invoice_items(product_id)",
    ],
  },
  {
    version: 6,
    name: "inventory_products",
    statements: [
      `CREATE TABLE IF NOT EXISTS products (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        name_ar TEXT,
        category TEXT,
        description TEXT,
        description_ar TEXT,
        price REAL NOT NULL DEFAULT 0,
        cost REAL NOT NULL DEFAULT 0,
        currency TEXT DEFAULT 'EGP',
        stock INTEGER NOT NULL DEFAULT 0,
        low_stock INTEGER NOT NULL DEFAULT 3,
        sizes TEXT DEFAULT '[]',
        colours TEXT DEFAULT '[]',
        photos TEXT DEFAULT '[]',
        active INTEGER NOT NULL DEFAULT 1,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT,
        deleted_at TEXT,
        deleted_by TEXT,
        is_demo INTEGER DEFAULT 0
      )`,
      "CREATE INDEX IF NOT EXISTS idx_products_active ON products(active, created_at DESC)",
      "CREATE INDEX IF NOT EXISTS idx_products_code ON products(code)",
      "CREATE INDEX IF NOT EXISTS idx_products_deleted ON products(deleted_at)",
      "ALTER TABLE order_items ADD COLUMN product_id TEXT",
      "ALTER TABLE order_items ADD COLUMN variant TEXT",
    ],
  },
  {
    version: 5,
    name: "scheduled_backups",
    statements: [
      `CREATE TABLE IF NOT EXISTS backups (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        created_at TEXT NOT NULL,
        size_bytes INTEGER DEFAULT 0,
        tables_json TEXT NOT NULL
      )`,
      "CREATE INDEX IF NOT EXISTS idx_backups_created ON backups(created_at)",
    ],
  },
  {
    version: 4,
    name: "two_factor_and_session_metadata",
    statements: [
      "ALTER TABLE users ADD COLUMN totp_secret TEXT",
      "ALTER TABLE users ADD COLUMN totp_enabled INTEGER DEFAULT 0",
      "ALTER TABLE users ADD COLUMN totp_confirmed_at TEXT",
      "ALTER TABLE users ADD COLUMN recovery_codes TEXT",
      "ALTER TABLE sessions ADD COLUMN ip TEXT",
      `CREATE TABLE IF NOT EXISTS login_tickets (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        attempts INTEGER DEFAULT 0
      )`,
      "CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)",
    ],
  },
  {
    version: 2,
    name: "foreign_keys_indexes_soft_delete",
    statements: [
      `CREATE TABLE IF NOT EXISTS rate_limits (
        key TEXT PRIMARY KEY, count INTEGER NOT NULL DEFAULT 0,
        window_start TEXT NOT NULL, blocked_until TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS order_items (
        id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        description TEXT NOT NULL, qty REAL DEFAULT 1, unit_price REAL DEFAULT 0, position INTEGER DEFAULT 0
      )`,
      `INSERT INTO order_items (id, order_id, description, qty, unit_price, position)
        SELECT 'oit_' || lower(hex(randomblob(7))), o.id,
          COALESCE(json_extract(j.value,'$.name'), json_extract(j.value,'$.description'), 'Item'),
          COALESCE(json_extract(j.value,'$.qty'), 1),
          COALESCE(json_extract(j.value,'$.price'), json_extract(j.value,'$.unit_price'), 0),
          j.key
        FROM orders o, json_each(o.items_json) j
        WHERE o.items_json IS NOT NULL AND o.items_json != ''`,
      ...rebuild("teams", `id TEXT PRIMARY KEY, name TEXT NOT NULL, name_ar TEXT,
        lead_id TEXT REFERENCES users(id) ON DELETE SET NULL, focus TEXT, created_at TEXT NOT NULL`),
      ...rebuild("users", `id TEXT PRIMARY KEY, name TEXT NOT NULL, name_ar TEXT,
        email TEXT NOT NULL UNIQUE, password_hash TEXT, role TEXT NOT NULL DEFAULT 'agent',
        title TEXT, title_ar TEXT, team_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
        manager_id TEXT REFERENCES users(id) ON DELETE SET NULL, quota_monthly REAL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active', phone TEXT, hue INTEGER DEFAULT 265,
        created_at TEXT NOT NULL, last_login_at TEXT, ics_token TEXT, is_demo INTEGER DEFAULT 0`),
      ...rebuild("companies", `id TEXT PRIMARY KEY, name TEXT NOT NULL, name_ar TEXT, industry TEXT,
        size TEXT, city TEXT, country TEXT, domain TEXT, phone TEXT,
        owner_id TEXT REFERENCES users(id) ON DELETE SET NULL, notes TEXT, created_at TEXT NOT NULL,
        deleted_at TEXT, deleted_by TEXT, is_demo INTEGER DEFAULT 0`),
      ...rebuild("contacts", `id TEXT PRIMARY KEY, name TEXT NOT NULL, name_ar TEXT, title TEXT, title_ar TEXT,
        company_id TEXT REFERENCES companies(id) ON DELETE SET NULL, email TEXT, phone TEXT,
        relationship TEXT NOT NULL DEFAULT 'prospect', owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        source TEXT, tags TEXT, notes TEXT, last_activity_at TEXT, created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL, wa_id TEXT, ig_id TEXT, fb_id TEXT,
        deleted_at TEXT, deleted_by TEXT, is_demo INTEGER DEFAULT 0`),
      ...rebuild("leads", `id TEXT PRIMARY KEY, name TEXT NOT NULL, company_name TEXT, email TEXT, phone TEXT,
        source TEXT, status TEXT NOT NULL DEFAULT 'new', score INTEGER DEFAULT 0,
        owner_id TEXT REFERENCES users(id) ON DELETE SET NULL, notes TEXT, created_at TEXT NOT NULL,
        deleted_at TEXT, deleted_by TEXT, is_demo INTEGER DEFAULT 0`),
      ...rebuild("deals", `id TEXT PRIMARY KEY, title TEXT NOT NULL,
        company_id TEXT REFERENCES companies(id) ON DELETE SET NULL,
        contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
        stage_id TEXT NOT NULL REFERENCES stages(id) ON DELETE RESTRICT,
        value REAL NOT NULL DEFAULT 0, currency TEXT DEFAULT 'EGP',
        owner_id TEXT REFERENCES users(id) ON DELETE SET NULL, expected_close TEXT, position INTEGER DEFAULT 0,
        notes TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, won_at TEXT,
        deleted_at TEXT, deleted_by TEXT, is_demo INTEGER DEFAULT 0`),
      ...rebuild("conversations", `id TEXT PRIMARY KEY,
        contact_id TEXT REFERENCES contacts(id) ON DELETE CASCADE, channel TEXT NOT NULL DEFAULT 'whatsapp',
        subject TEXT, status TEXT NOT NULL DEFAULT 'open', unread INTEGER DEFAULT 0,
        assignee_id TEXT REFERENCES users(id) ON DELETE SET NULL, last_message_at TEXT,
        last_message_preview TEXT, channel_ref TEXT, created_at TEXT NOT NULL,
        deleted_at TEXT, deleted_by TEXT, is_demo INTEGER DEFAULT 0`),
      ...rebuild("messages", `id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        direction TEXT NOT NULL, author_name TEXT, body TEXT NOT NULL, sent_at TEXT NOT NULL,
        is_demo INTEGER DEFAULT 0`),
      ...rebuild("tasks", `id TEXT PRIMARY KEY, title TEXT NOT NULL, notes TEXT, due_date TEXT,
        priority TEXT DEFAULT 'normal', status TEXT DEFAULT 'open',
        contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
        deal_id TEXT REFERENCES deals(id) ON DELETE SET NULL,
        assignee_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL, created_at TEXT NOT NULL,
        completed_at TEXT, deleted_at TEXT, deleted_by TEXT, is_demo INTEGER DEFAULT 0`),
      ...rebuild("events", `id TEXT PRIMARY KEY, title TEXT NOT NULL, type TEXT DEFAULT 'meeting',
        start_at TEXT NOT NULL, end_at TEXT, location TEXT,
        contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
        owner_id TEXT REFERENCES users(id) ON DELETE SET NULL, notes TEXT, created_at TEXT NOT NULL,
        deleted_at TEXT, deleted_by TEXT, is_demo INTEGER DEFAULT 0`),
      ...rebuild("invoices", `id TEXT PRIMARY KEY, number TEXT NOT NULL,
        contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
        deal_id TEXT REFERENCES deals(id) ON DELETE SET NULL, issue_date TEXT NOT NULL, due_date TEXT,
        currency TEXT DEFAULT 'EGP', status TEXT DEFAULT 'draft', tax_rate REAL DEFAULT 14,
        discount REAL DEFAULT 0, notes TEXT, public_token TEXT, public_token_expires_at TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT, deleted_by TEXT,
        is_demo INTEGER DEFAULT 0`),
      ...rebuild("invoice_items", `id TEXT PRIMARY KEY,
        invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
        description TEXT NOT NULL, description_ar TEXT, qty REAL DEFAULT 1, unit_price REAL DEFAULT 0,
        position INTEGER DEFAULT 0`),
      ...rebuild("orders", `id TEXT PRIMARY KEY, number TEXT NOT NULL,
        contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL, customer_name TEXT NOT NULL,
        customer_email TEXT, customer_phone TEXT, address TEXT, city TEXT, channel TEXT DEFAULT 'storefront',
        total REAL NOT NULL DEFAULT 0, currency TEXT DEFAULT 'EGP', status TEXT NOT NULL DEFAULT 'new',
        items_json TEXT, note TEXT, source TEXT DEFAULT 'website', created_at TEXT NOT NULL,
        deleted_at TEXT, deleted_by TEXT, is_demo INTEGER DEFAULT 0`),
      ...rebuild("sessions", `token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL, expires_at TEXT NOT NULL, last_seen_at TEXT, user_agent TEXT`),
      `CREATE INDEX IF NOT EXISTS idx_contacts_relationship ON contacts(relationship, created_at)`,
      `CREATE INDEX IF NOT EXISTS idx_contacts_owner ON contacts(owner_id)`,
      `CREATE INDEX IF NOT EXISTS idx_contacts_company ON contacts(company_id)`,
      `CREATE INDEX IF NOT EXISTS idx_contacts_created ON contacts(created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_contacts_email ON contacts(email)`,
      `CREATE INDEX IF NOT EXISTS idx_contacts_deleted ON contacts(deleted_at)`,
      `CREATE INDEX IF NOT EXISTS idx_companies_created ON companies(created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_deals_stage ON deals(stage_id, position)`,
      `CREATE INDEX IF NOT EXISTS idx_deals_owner ON deals(owner_id)`,
      `CREATE INDEX IF NOT EXISTS idx_deals_created ON deals(created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_deals_deleted ON deals(deleted_at)`,
      `CREATE INDEX IF NOT EXISTS idx_conversations_last ON conversations(last_message_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, sent_at)`,
      `CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_id, status)`,
      `CREATE INDEX IF NOT EXISTS idx_events_owner ON events(owner_id, start_at)`,
      `CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices(status, issue_date DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_invoices_token ON invoices(public_token)`,
      `CREATE INDEX IF NOT EXISTS idx_invoice_items_invoice ON invoice_items(invoice_id, position)`,
      `CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id, position)`,
  `CREATE INDEX IF NOT EXISTS idx_products_active ON products(active, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_products_code ON products(code)`,
  `CREATE INDEX IF NOT EXISTS idx_products_deleted ON products(deleted_at)`,
      `CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_audit_created ON audit(created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)`,
      `CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)`,
      `CREATE INDEX IF NOT EXISTS idx_users_token ON users(ics_token)`,
      `CREATE INDEX IF NOT EXISTS idx_activity_created ON activity(created_at DESC)`,
    ],
  },
  {
    version: 3,
    name: "drop_orders_items_json",
    statements: [`ALTER TABLE orders DROP COLUMN items_json`],
  },
];


// A database built from the base schema starts one step behind the app: the
// migrations carry every column added since, and some of them also move data
// around in a shape the base schema no longer has. Only the column additions are
// safe to replay, so that is exactly what a fresh database gets.
function addMissingColumns(sql: SqlStorage) {
  // Replayed in migration order, statement by statement, keeping only the ones
  // that build structure: tables, indexes, and added columns. Anything that moves
  // data, drops a table or renames one is skipped, because the base schema is
  // newer than some migrations and their data steps assume a shape it no longer
  // has. Order matters inside a migration (a column is added before the index
  // that names it), so statements are never reordered.
  const keep = (statement: string) =>
    /^\s*CREATE (TABLE|INDEX|UNIQUE INDEX)\b/i.test(statement) || /^\s*ALTER TABLE .+ ADD COLUMN /i.test(statement);
  for (const migration of [...MIGRATIONS].sort((a, b) => a.version - b.version)) {
    for (const statement of migration.statements) {
      if (!keep(statement)) continue;
      try {
        sql.exec(statement);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        // Already there: the base schema carries it, which is the point.
        if (/already exists|duplicate column name/i.test(message)) continue;
        throw err;
      }
    }
  }
  // The shift columns arrived by rebuilding the drawers table, and a rebuild
  // cannot be replayed on a fresh database, so they are added directly here.
  for (const statement of [
    "ALTER TABLE drawers ADD COLUMN shift_no INTEGER",
    "ALTER TABLE drawers ADD COLUMN counted_json TEXT",
    "ALTER TABLE drawers ADD COLUMN expected_json TEXT",
  ]) {
    try {
      sql.exec(statement);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (/duplicate column name/i.test(message)) continue;
      throw err;
    }
  }
}

export class Database {
  ctx: DurableObjectState;

  constructor(ctx: DurableObjectState) {
    this.ctx = ctx;
    ctx.blockConcurrencyWhile(async () => {
      const sql = ctx.storage.sql;
      const q = (query: string, ...params: unknown[]) => {
        try {
          return sql.exec(query, ...params).toArray() as any[];
        } catch {
          return [];
        }
      };
      q("PRAGMA foreign_keys = ON");
      q(`CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL
      )`);
      const hasUsers = q("SELECT name FROM sqlite_master WHERE type='table' AND name='users'").length > 0;
      if (!hasUsers) {
        // A brand-new database — a new place, or a workspace being set up — starts
        // from the base schema and then runs the same migration chain as everyone
        // else. It used to be stamped with the latest version and skip the chain,
        // which left a fresh database without every column the app writes: the
        // first invoice in a new place failed on a missing payment_method. A
        // statement whose column already exists is skipped, so the base schema can
        // carry a column that a later migration also adds.
        for (const statement of SCHEMA_V2) sql.exec(statement);
        addMissingColumns(sql);
        // Without this row every permission check answers "no": the map is read
        // from settings, not compiled in, so a workspace built from nothing would
        // sign its own admin in and then refuse them everything.
        sql.exec(
          "INSERT OR IGNORE INTO settings (key, value) VALUES ('role_permissions', ?)",
          JSON.stringify(DEFAULT_ROLE_PERMISSIONS)
        );
        sql.exec(
          "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?,?,?)",
          LATEST_VERSION, "initial_schema", new Date().toISOString()
        );
      }
      {
        const applied = new Set(q("SELECT version FROM schema_migrations").map((r) => Number(r.version)));
        if (applied.size === 0) {
          sql.exec(
            "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (1,?,?)",
            "legacy_baseline", new Date().toISOString()
          );
          applied.add(1);
        }
        // Applied oldest first. The list is written newest-first for reading, so a
        // database built from scratch used to run v18 before v11 had created the
        // table v17 rebuilds. An existing database has every version recorded, so
        // the order changes nothing for it.
        for (const migration of [...MIGRATIONS].sort((a, b) => a.version - b.version)) {
          if (applied.has(migration.version)) continue;
          q("PRAGMA foreign_keys = OFF");
          try {
            ctx.storage.transactionSync(() => {
              for (const statement of migration.statements) {
                try {
                  sql.exec(statement);
                } catch (err) {
                  const message = err instanceof Error ? err.message : String(err);
                  // The base schema already carries this column: the migration is a
                  // no-op here, not a failure.
                  if (/duplicate column name/i.test(message)) continue;
                  throw err;
                }
              }
            });
            sql.exec(
              "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?,?,?)",
              migration.version, migration.name, new Date().toISOString()
            );
          } catch (err) {
            // A failed migration leaves the database untouched; surface it loudly and
            // stop the chain, so a later migration never runs on a half-migrated base.
            sql.exec(
              "INSERT OR REPLACE INTO settings (key, value) VALUES ('migration_error', ?)",
              `v${migration.version}: ${err instanceof Error ? err.message : String(err)}`
            );
            q("PRAGMA foreign_keys = ON");
            break;
          }
          q("PRAGMA foreign_keys = ON");
        }
      }
      // backfill order_items from the legacy JSON column, once
      try {
        const legacy = q("SELECT id, items_json FROM orders WHERE items_json IS NOT NULL AND items_json != ''");
        for (const row of legacy) {
          const existing = q("SELECT COUNT(*) AS n FROM order_items WHERE order_id = ?", row.id)[0];
          if (existing && Number(existing.n) > 0) continue;
          let items: any[] = [];
          try {
            items = JSON.parse(row.items_json);
          } catch {
            items = [];
          }
          items.forEach((item, index) => {
            sql.exec(
              "INSERT INTO order_items (id, order_id, description, qty, unit_price, position) VALUES (?,?,?,?,?,?)",
              `oit_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`, row.id,
              String(item.name || item.description || "Item"), Number(item.qty || 1), Number(item.price || item.unit_price || 0), index
            );
          });
        }
      } catch {
        /* nothing to backfill */
      }
      // Reconcile role permissions: a workspace created before a permission
      // existed keeps its stored map, so newly shipped permissions are merged in
      // once and never silently lock the owner out of a new capability.
      try {
        const row = q("SELECT value FROM settings WHERE key = 'role_permissions'")[0];
        if (row) {
          const stored = JSON.parse(row.value || "{}");
          let changed = false;
          for (const [role, perms] of Object.entries(DEFAULT_ROLE_PERMISSIONS)) {
            const current: string[] = Array.isArray(stored[role]) ? stored[role] : [];
            for (const perm of perms) {
              if (!current.includes(perm)) { current.push(perm); changed = true; }
            }
            stored[role] = current;
          }
          if (changed) {
            sql.exec("UPDATE settings SET value = ? WHERE key = 'role_permissions'", JSON.stringify(stored));
          }
        }
      } catch {
        /* permissions stay as stored */
      }
      const stageCount = q("SELECT COUNT(*) AS n FROM stages")[0];
      if (!stageCount || !Number(stageCount.n)) {
        for (const s of DEFAULT_STAGES) {
          sql.exec(
            "INSERT INTO stages (id, key, name_en, name_ar, position, probability, color) VALUES (?,?,?,?,?,?,?)",
            s.key, s.key, s.name_en, s.name_ar, s.position, s.probability, s.color
          );
        }
      }
      const perms = q("SELECT value FROM settings WHERE key = 'role_permissions'");
      if (!perms.length) {
        sql.exec(
          "INSERT INTO settings (key, value) VALUES ('role_permissions', ?)",
          JSON.stringify(DEFAULT_ROLE_PERMISSIONS)
        );
      }
    });
  }

  // A Durable Object that was already warm when new code shipped keeps its old
  // instance, so pending migrations are also checked on the request path.
  private migrationsReady = false;
  private ensureMigrations() {
    if (this.migrationsReady) return;
    const sql = this.ctx.storage.sql;
    const q = (query: string) => {
      try { return sql.exec(query).toArray() as any[]; } catch { return []; }
    };
    const row = q("SELECT MAX(version) AS v FROM schema_migrations")[0];
    if (row && Number(row.v) >= LATEST_VERSION) {
      this.migrationsReady = true;
      return;
    }
    // A database whose storage was emptied (a place being deleted, then opened
    // again) has no tables at all: the base schema is created here too, so this
    // path can build a workspace from nothing, not only patch an existing one.
    const hasUsers = q("SELECT name FROM sqlite_master WHERE type='table' AND name='users'").length > 0;
    if (!hasUsers) {
      for (const statement of SCHEMA_V2) sql.exec(statement);
      addMissingColumns(sql);
      sql.exec(
        "INSERT OR IGNORE INTO settings (key, value) VALUES ('role_permissions', ?)",
        JSON.stringify(DEFAULT_ROLE_PERMISSIONS)
      );
      sql.exec(
        "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?,?,?)",
        LATEST_VERSION, "initial_schema", new Date().toISOString()
      );
      this.migrationsReady = true;
      return;
    }
    const applied = new Set(q("SELECT version FROM schema_migrations").map((r) => Number(r.version)));
    for (const migration of [...MIGRATIONS].sort((a, b) => a.version - b.version)) {
      if (applied.has(migration.version)) continue;
      try { q("PRAGMA foreign_keys = OFF"); } catch { /* ignore */ }
      try {
        this.ctx.storage.transactionSync(() => {
          for (const statement of migration.statements) {
            try {
              sql.exec(statement);
            } catch (err) {
              const message = err instanceof Error ? err.message : String(err);
              if (/duplicate column name/i.test(message)) continue;
              throw err;
            }
          }
        });
        sql.exec(
          "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?,?,?)",
          migration.version, migration.name, new Date().toISOString()
        );
      } catch (err) {
        sql.exec(
          "INSERT OR REPLACE INTO settings (key, value) VALUES ('migration_error', ?)",
          `v${migration.version}: ${err instanceof Error ? err.message : String(err)}`
        );
        try { q("PRAGMA foreign_keys = ON"); } catch { /* ignore */ }
        return;
      }
    }
    try { q("PRAGMA foreign_keys = ON"); } catch { /* ignore */ }
    this.migrationsReady = true;
  }

  async fetch(req: Request): Promise<Response> {
    if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
    try { this.ensureMigrations(); } catch { /* surfaced through settings.migration_error */ }
    let body: { statements: Stmt[]; transaction?: boolean; wipe?: boolean };
    try {
      body = await req.json();
    } catch {
      return Response.json({ error: "bad_json" }, { status: 400 });
    }
    if (body.wipe) {
      await this.ctx.storage.deleteAll();
      // The object stays alive after its storage is gone, and it would otherwise
      // keep the "already migrated" flag and serve an empty database. Clearing it
      // means the next request rebuilds the schema from scratch.
      this.migrationsReady = false;
      return Response.json({ results: [] });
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
