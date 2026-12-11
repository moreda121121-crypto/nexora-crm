// NEXORA CRM — the places registry.
//
// Every place is its own database: one Durable Object instance per place, named
// "place:<slug>", holding the full CRM schema and nothing belonging to anybody
// else. This registry is the only thing that knows the places exist, and it holds
// a shop's name, its link and its status — never a customer, an invoice or a user.
//
// It speaks the same tiny RPC the Database object speaks (/rpc with a list of
// statements), so the helpers that already exist keep working against it.
import type { Stmt } from "./db";

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS places (
     id TEXT PRIMARY KEY,
     slug TEXT UNIQUE NOT NULL,
     name TEXT NOT NULL,
     logo TEXT,
     status TEXT NOT NULL DEFAULT 'active',
     created_at TEXT NOT NULL,
     created_by TEXT
   )`,
];

export class Registry {
  ctx: DurableObjectState;

  constructor(ctx: DurableObjectState) {
    this.ctx = ctx;
    ctx.blockConcurrencyWhile(async () => {
      const sql = ctx.storage.sql;
      for (const statement of SCHEMA) sql.exec(statement);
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
      const results = body.transaction && statements.length > 1 ? this.ctx.storage.transactionSync(run) : run();
      return Response.json({ results });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return Response.json({ error: "sql_error", message }, { status: 400 });
    }
  }
}

export type Place = {
  id: string;
  slug: string;
  name: string;
  logo: string | null;
  status: string;
  created_at: string;
  created_by: string | null;
};

async function rpc(env: any, statements: Stmt[]): Promise<any[][]> {
  if (!env.REGISTRY) throw new Error("registry_not_bound");
  const stub = env.REGISTRY.get(env.REGISTRY.idFromName("registry"));
  const res = await stub.fetch("https://do/rpc", { method: "POST", body: JSON.stringify({ statements }) });
  const data: any = await res.json();
  if (data.error) throw new Error(data.message || data.error);
  return data.results as any[][];
}

export async function registryRun(env: any, statements: Stmt[], transaction = true): Promise<any[][]> {
  if (!env.REGISTRY) throw new Error("registry_not_bound");
  const stub = env.REGISTRY.get(env.REGISTRY.idFromName("registry"));
  const res = await stub.fetch("https://do/rpc", { method: "POST", body: JSON.stringify({ statements, transaction }) });
  const data: any = await res.json();
  if (data.error) throw new Error(data.message || data.error);
  return data.results as any[][];
}

export async function registryAll<T = any>(env: any, sql: string, params: unknown[] = []): Promise<T[]> {
  const [rows] = await rpc(env, [{ sql, params }]);
  return (rows ?? []) as T[];
}

export async function listPlaces(env: any): Promise<Place[]> {
  return registryAll<Place>(env, "SELECT * FROM places ORDER BY created_at ASC");
}

export async function getPlace(env: any, slug: string): Promise<Place | null> {
  const rows = await registryAll<Place>(env, "SELECT * FROM places WHERE lower(slug) = lower(?)", [slug]);
  return rows.length ? rows[0] : null;
}

// The slug is what ends up in the link a customer bookmarks, so it is checked
// here as well as in the form: lowercase letters, digits and single dashes.
export function slugProblem(slug: string): string | null {
  if (!/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/.test(slug)) return "slug_invalid";
  if (["api", "print", "p", "login", "assets", "www", "admin", "store"].includes(slug)) return "slug_reserved";
  return null;
}
