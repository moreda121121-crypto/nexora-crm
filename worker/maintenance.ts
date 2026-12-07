// NEXORA CRM — scheduled maintenance: daily/weekly backups with rotation and
// audit pruning that exports what it removes instead of dropping it.
import type { Env } from "./db";
import { all, exec, getSettings, nowIso } from "./api";

const KEEP_DAILY = 7;
const KEEP_WEEKLY = 4;
const BACKUP_TABLES = [
  "teams", "users", "companies", "contacts", "leads", "stages", "deals", "conversations",
  "messages", "tasks", "events", "invoices", "invoice_items", "orders", "order_items",
  "attachments", "notifications", "audit", "channels", "invites", "activity",
];
const SECRET_SETTINGS = [
  "smtp_password", "resend_key", "postmark_token", "meta_app_secret", "meta_verify_token",
  "meta_page_token", "meta_wa_token", "whatsapp_token", "instagram_token", "facebook_token",
  "storefront_key", "webhook_secret", "virustotal_key",
];

export async function buildBackupPayload(env: Env) {
  const data: Record<string, any[]> = {};
  for (const table of BACKUP_TABLES) data[table] = await all(env, `SELECT * FROM ${table}`);
  const settings = await getSettings(env);
  const redacted: Record<string, string> = { ...settings };
  for (const key of SECRET_SETTINGS) if (key in redacted) redacted[key] = "";
  return {
    format: "nexora-backup",
    version: 2,
    exported_at: nowIso(),
    tables: data,
    settings: redacted,
    note: "Settings secrets are redacted. Re-enter them after a restore.",
  };
}

export async function createBackup(env: Env, kind: string) {
  const payload = await buildBackupPayload(env);
  const body = JSON.stringify(payload);
  const id = `bak_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
  await exec(env, "INSERT INTO backups (id, kind, created_at, size_bytes, tables_json) VALUES (?,?,?,?,?)", [
    id, kind, nowIso(), body.length, body,
  ]);
  const daily = await all<any>(env, "SELECT id FROM backups WHERE kind = 'daily' ORDER BY created_at DESC");
  for (const row of daily.slice(KEEP_DAILY)) await exec(env, "DELETE FROM backups WHERE id = ?", [row.id]);
  const weekly = await all<any>(env, "SELECT id FROM backups WHERE kind = 'weekly' ORDER BY created_at DESC");
  for (const row of weekly.slice(KEEP_WEEKLY)) await exec(env, "DELETE FROM backups WHERE id = ?", [row.id]);
  await exec(env, "INSERT OR REPLACE INTO settings (key, value) VALUES ('last_backup_at', ?)", [nowIso()]);
  await exec(env, "INSERT OR REPLACE INTO settings (key, value) VALUES ('last_backup_status', ?)", [
    `ok ${kind} ${Math.round(body.length / 1024)} KB`,
  ]);
  return { id, size: body.length, kind };
}

export async function pruneAudit(env: Env) {
  const settings = await getSettings(env);
  const days = Math.max(30, Number(settings.audit_retention_days || 180));
  const cutoff = new Date(Date.now() - days * 864e5).toISOString();
  const doomed = await all<any>(env, "SELECT * FROM audit WHERE created_at < ? ORDER BY created_at LIMIT 5000", [cutoff]);
  if (!doomed.length) {
    await exec(env, "INSERT OR REPLACE INTO settings (key, value) VALUES ('last_prune_at', ?)", [nowIso()]);
    return { pruned: 0, exported: "" };
  }
  // Export first, then delete: nothing leaves the workspace silently.
  const exportId = `bak_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
  const body = JSON.stringify({ format: "nexora-audit-export", exported_at: nowIso(), rows: doomed });
  await exec(env, "INSERT INTO backups (id, kind, created_at, size_bytes, tables_json) VALUES (?,?,?,?,?)", [
    exportId, "audit", nowIso(), body.length, body,
  ]);
  for (const row of doomed) await exec(env, "DELETE FROM audit WHERE id = ?", [row.id]);
  await exec(env, "INSERT OR REPLACE INTO settings (key, value) VALUES ('last_prune_at', ?)", [nowIso()]);
  await exec(env, "INSERT OR REPLACE INTO settings (key, value) VALUES ('last_prune_status', ?)", [
    `pruned ${doomed.length} entries older than ${days} days`,
  ]);
  return { pruned: doomed.length, exported: exportId };
}

export async function runMaintenance(env: Env, cron = "0 1 * * *") {
  const results: any = {};
  try {
    const now = new Date();
    const isWeekly = now.getUTCDay() === 5 || cron === "weekly";
    results.backup = await createBackup(env, isWeekly ? "weekly" : "daily");
  } catch (err) {
    results.backup = { error: err instanceof Error ? err.message : String(err) };
    await exec(env, "INSERT OR REPLACE INTO settings (key, value) VALUES ('last_backup_status', ?)", [
      `failed: ${err instanceof Error ? err.message : String(err)}`,
    ]).catch(() => undefined);
  }
  try {
    results.audit = await pruneAudit(env);
  } catch (err) {
    results.audit = { error: err instanceof Error ? err.message : String(err) };
  }
  return results;
}
