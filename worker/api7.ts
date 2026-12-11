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

// A logo is printed, so it has to be a whole image and not the first slice of
// one. Checking the magic bytes at both ends catches a truncated upload, which
// otherwise stores fine and then prints as a band at the top of the paper.
export function logoProblem(value: string): string | null {
  if (!value) return null;
  if (value.length > 400_000) return "logo_invalid";
  const m = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!m) return "logo_invalid";
  let bytes: Uint8Array;
  try {
    const bin = atob(m[2]);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  } catch {
    return "logo_invalid";
  }
  if (bytes.length < 128) return "logo_invalid";
  const kind = m[1] === "jpg" ? "jpeg" : m[1];
  const last = bytes.length;
  const png = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[last - 8] === 0x49 && bytes[last - 7] === 0x45 && bytes[last - 6] === 0x4e && bytes[last - 5] === 0x44;
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[last - 2] === 0xff && bytes[last - 1] === 0xd9;
  const webp = bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
  const whole = (kind === "png" && png) || (kind === "jpeg" && jpeg) || (kind === "webp" && webp);
  return whole ? null : "logo_invalid";
}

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
      const address = String(body?.address || "").trim().slice(0, 160);
      const phone = String(body?.phone || "").trim().slice(0, 40);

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
      // the attachment path allows, and it has to be a whole image: the magic
      // bytes at the start and the end-of-file marker at the end. A truncated
      // upload used to be stored happily and then print as a slice of itself.
      if (logo) {
        const bad = logoProblem(logo);
        if (bad) return fail(bad);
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
          // The paper belongs to this shop, not to the app: its name, its address
          // and its phone go into the settings the printed receipt and the A4
          // invoice read, so nothing from another shop can appear on its slip.
          setting("receipt_title_ar", name),
          setting("receipt_shop", name),
          // Arabic first, the way he wants every screen of a new shop to open.
          setting("default_locale", "ar")];
        if (address) statements.push(setting("receipt_footer", address));
        if (phone) statements.push(setting("receipt_phone", phone));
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
