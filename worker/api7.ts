// NEXORA CRM — places: one database per shop, and the only routes that know more
// than one of them exists.
//
// Everything here is admin-only and only answers on the original workspace: a
// place can never list, create or delete places, because on a place these routes
// do not exist at all.
import type { Stmt } from "./db";
import {
  all, can, fail, hashPassword, json, nowIso, requireUser, run, uid, type Ctx, type Route,
} from "./api";
import { getPlace, listPlaces, registryRun, slugProblem } from "./registry";

const rootOnly = (env: any) => (env.PLACE ? fail("root_only", 403) : null);

const link = (url: URL, slug: string) => `${url.origin}/p/${slug}/`;

const setting = (key: string, value: string): Stmt => ({
  sql: "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  params: [key, value],
});

export const routes7: Route[] = [
  {
    method: "GET",
    path: "/api/places",
    handler: async ({ env, user, url }) => {
      requireUser({ env, user } as Ctx);
      const guard = rootOnly(env);
      if (guard) return guard;
      if (!(await can(env, user, "manage_staff"))) return fail("forbidden", 403);
      const places = await listPlaces(env);
      return json({
        places: places.map((p) => ({
          id: p.id, slug: p.slug, name: p.name, logo: p.logo || "", status: p.status,
          created_at: p.created_at, link: link(url, p.slug),
        })),
      });
    },
  },
  {
    // Creating a place is four steps and every one of them has to land, or none:
    // a registry row with no database behind it is a link that 404s, and a
    // database with no registry row is data nobody can reach.
    method: "POST",
    path: "/api/places",
    handler: async ({ env, user, body, url }) => {
      requireUser({ env, user } as Ctx);
      const guard = rootOnly(env);
      if (guard) return guard;
      if (!(await can(env, user, "manage_staff"))) return fail("forbidden", 403);

      const name = String(body?.name || "").trim().slice(0, 80);
      const slug = String(body?.slug || "").trim().toLowerCase();
      const adminName = String(body?.adminName || "").trim().slice(0, 80);
      const adminEmail = String(body?.adminEmail || "").trim().toLowerCase();
      const password = String(body?.password || "");
      const logo = String(body?.logo || "");

      if (!name) return fail("name_required");
      const slugBad = slugProblem(slug);
      if (slugBad) return fail(slugBad);
      if (!adminName) return fail("admin_name_required");
      if (!adminEmail.includes("@")) return fail("email_invalid");
      // The same rule the people screen enforces, so a place cannot be opened
      // with a password the app would refuse for a cashier.
      if (String(password).length < 10 || !/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
        return fail("password_too_short");
      }
      // A logo ends up on printed paper, so it is capped well under the 1.2 MB
      // the attachment path allows.
      if (logo && (!/^data:image\/(png|jpeg|jpg|webp);base64,/.test(logo) || logo.length > 400_000)) {
        return fail("logo_invalid");
      }
      if (await getPlace(env, slug)) return fail("slug_taken", 409);

      const id = uid("plc");
      await registryRun(env, [{
        sql: "INSERT INTO places (id,slug,name,logo,status,created_at,created_by) VALUES (?,?,?,?,?,?,?)",
        params: [id, slug, name, logo || null, "active", nowIso(), user.id],
      }]);

      try {
        // Step two: the place's own database. Reading it once is what creates the
        // schema — the Durable Object runs its migrations on first touch — so a
        // new place is never a half-built workspace.
        const placeEnv = { ...env, PLACE: `place:${slug}` };
        await all(placeEnv, "SELECT 1 AS up");

        // Step three: its first person, as أدمن rather than مدير, because مدير is
        // refused the staff screen and the person opening a place has to be able
        // to add their own cashier. Same password rule as the people screen.
        const userId = uid("usr");
        const statements: Stmt[] = [{
          sql: "INSERT INTO users (id,name,email,password_hash,role,title,status,hue,created_at,is_demo) VALUES (?,?,?,?,?,?,?,?,?,0)",
          params: [userId, adminName, adminEmail, await hashPassword(password), "admin", "", "active", 265, nowIso()],
        }, setting("workspace_name", name),
          // Arabic first, the way he wants every screen of a new shop to open.
          setting("default_locale", "ar")];
        if (logo) statements.push(setting("receipt_logo", logo));
        await run(placeEnv, statements);
      } catch (err) {
        // Nothing half-built is left behind: the registry row goes and the
        // database behind it is wiped, so the same slug can be tried again.
        await registryRun(env, [{ sql: "DELETE FROM places WHERE id = ?", params: [id] }]).catch(() => undefined);
        await run({ ...env, PLACE: `place:${slug}` }, [], true, true).catch(() => undefined);
        const message = err instanceof Error ? err.message : String(err);
        return fail(`place_failed: ${message.slice(0, 160)}`, 500);
      }

      return json({ id, slug, name, link: link(url, slug) });
    },
  },
  {
    method: "DELETE",
    path: "/api/places/:slug",
    handler: async ({ env, user, params }) => {
      requireUser({ env, user } as Ctx);
      const guard = rootOnly(env);
      if (guard) return guard;
      if (!(await can(env, user, "manage_staff"))) return fail("forbidden", 403);
      const place = await getPlace(env, params.slug);
      if (!place) return fail("not_found", 404);
      // The registry row goes first, so the link stops resolving immediately,
      // then the database behind it is emptied.
      await registryRun(env, [{ sql: "DELETE FROM places WHERE id = ?", params: [place.id] }]);
      await run({ ...env, PLACE: `place:${place.slug}` }, [], true, true).catch(() => undefined);
      return json({ ok: true });
    },
  },
];
