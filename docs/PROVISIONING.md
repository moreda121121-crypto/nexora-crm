# Provisioning a new place

Written 2026-12-11 for the run that builds it. Nothing below is built yet; this is
the design, with the exact places in the code it touches, so the work starts from a
decision instead of from a blank page.

## What he approved

Each place is its own space: its own database, its own users, its own name and logo,
and it cannot see another place's anything. The app is one place by construction —
there is no `place_id` on any table — so the only honest route is a separate SQLite
database per place, resolved from the link the customer opens.

## The mechanism

The worker already runs on a SQLite-backed Durable Object (`class Database` in
`worker/db.ts`), and `env.DB.idFromName(name)` hands back a different database for
every name. That is the whole multi-tenancy story: one DO instance per place, named
`place:<slug>`, and nothing is shared because nothing is in the same database.

1. **A registry.** One more DO instance, `registry`, holding only:

   ```sql
   CREATE TABLE places (
     id TEXT PRIMARY KEY, slug TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
     logo TEXT, host TEXT, status TEXT NOT NULL DEFAULT 'active',
     created_at TEXT NOT NULL, created_by TEXT
   );
   ```

   The registry holds no customer data, so a compromise there is a list of shop names
   and nothing more.

2. **Resolving the place from the request.** In `worker/index.ts`, before the route
   table runs:
   - `Host` of `<slug>.<domain>` wins when present (a real subdomain per place);
   - otherwise a path prefix `/p/<slug>/…`, which is what works on the workers.dev
     domain today. The prefix is stripped before matching routes, so every existing
     route keeps working unchanged and `/p/<slug>/api/session` reaches the same
     handler with `env.DB` pointed at that place's DO.
   - no prefix and no subdomain resolves to the existing database, so the current
     staging app keeps behaving exactly as it does now. That is the safety net.

3. **Pointing `env.DB` at the right instance.** Do not thread a new field through
   every handler: build a per-request `env` copy with `DB` replaced by the namespace
   stub for that place. One place in `worker/index.ts`, no changes to the 60-odd
   routes.

4. **Creating a place** (admin only, on the default place): `POST /api/places`
   writes the registry row, then calls the new DO once so its migrations run, then
   seeds that database with the shop's name, logo and one admin user with a password
   the operator types. Nothing is copied from the current place except the product
   catalogue if the operator asks for it — default is an empty catalogue.

5. **The page.** `/places` in the SPA, admin only: a list of places (name, link, when
   created, status) and one dialog to add one (name, slug, logo upload, admin name,
   admin password). Same one-column dialog shape as المستخدمون والصلاحيات, and the
   same rule for the password. Each row offers the place's own link, copyable.

6. **Isolation proof.** Create a throwaway place, sign in to it, create one invoice,
   then sign in to the main place and confirm that invoice number, contact and
   product do not exist there — and the reverse. Then delete the throwaway place,
   which means deleting its DO rows and its registry row.

## What will bite

- **Migrations.** `ensureMigrations` runs per database. A new place starts at
  `LATEST_VERSION` after its first call; an existing place must not be re-migrated by
  the registry path. Read `schema_migrations` in each DO before bumping
  `LATEST_VERSION`.
- **The cron.** The five-minute keep-warm and the nightly backup run against one
  database today. With places, the scheduled handler has to iterate the registry and
  warm each place, or the first click of the day pays a cold start per place.
- **Sessions.** A session cookie is per place, because the session table lives in that
  place's database. Two places in one browser means two cookies — scope the cookie
  name or path by slug, or accept that signing into one signs out of the other.
- **Public links.** `/api/public/…` (storefront, invoice links) must resolve the place
  from the link too, or a customer's invoice link opens the wrong shop.
- **The free plan.** Each DO is a separate database with its own cold start. Ten
  places is ten cold starts. Say that to him plainly rather than discovering it on
  his first customer.

## Order of work

1. Registry DO + `/api/places` (list, create, delete) — behind admin only.
2. Host and path resolution in `worker/index.ts`, with the default place untouched.
3. The `/places` page.
4. Isolation proof, then the cron and public-link fixes.
5. Screenshots at 390 and 1280 of the places page and one provisioned place.
