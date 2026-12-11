# HANDOFF — NEXORA CRM

Written 2026-12-11 by the audit/finish agent. Everything below was checked against
the live staging deployment, not against the code alone.

## Where it runs

- Staging: https://nexora-crm-staging.morida12112000.workers.dev (Cloudflare Workers, SQLite Durable Object).
- Production: untouched. Nothing here has ever been deployed to production.
- Latest deployed version: `996aaeaf-6a24-45a2-85ce-0e0cfa8c09fa` (2026-12-11 ~19:52 EET).
- Repo: `moreda121121-crypto/nexora-crm`, branch `main`.
- Deploy: `npm run deploy` (vite build + wrangler deploy) with the deploy token in the vault.
- Database version: `worker/db.ts` `LATEST_VERSION = 17`. Migration 17 rebuilds the
  `drawers` table for shift close (shift_no, counted_json, expected_json, one open
  drawer per person via a partial unique index).

## Logins (identifiers, not passwords)

Passwords are stored hashed (`pbkdf2$100000$<salt>$<hash>`, 100k iterations,
per-user salt) and are never returned by any API. `/api/backup` (admin only) is the
one place a hash can be seen, and it is only the hash.

| account | identifiers that sign in | level |
| --- | --- | --- |
| Mohamed Reda (`morida12112000@gmail.com`) | email `morida12112000@gmail.com`, alias `admin@nexora.demo`, name `Mohamed Reda` | أدمن (role `admin`) |
| كاشير المحل (`cashier@nexora.demo`) | **missing from the users table at the time of writing — see "Open problems"** | sales |

`/api/auth/login` accepts, in order: an email, a phone number (digits only, spaces /
dashes / `+` stripped), a `login_aliases` address, and finally the person's name
(exactly one match required).

## The three levels, as the server enforces them

- **أدمن (role `admin`)** — everything: people, settings, trash/hard delete, backup,
  restore, invoices (edit, delete), purchases, drawers, payments.
- **مدير (role `owner`)** — the business and its money: invoices (edit and delete),
  purchases, drawers, trash, settings. **Refused**: staff list and staff create
  (`403 forbidden`), full backup (`403 owner_only`).
- **مبيعات (role `sales`)** — the counter: own invoices, own shift, payments.
  **Refused**: purchases, drawers list, staff, trash, settings, backup, invoice edit
  (`409 invoice_locked`), invoice delete (`403 owner_only`).

Proven with real sessions (not by reading code), 2026-12-11:

| check | مبيعات | مدير | أدمن |
| --- | --- | --- | --- |
| GET /api/invoices | 200 | 200 | 200 |
| GET /api/purchases | 403 | 200 | 200 |
| GET /api/drawers | 403 | 200 | 200 |
| GET /api/staff | 403 | 403 | 200 |
| POST /api/staff | 403 | 403 | 200 |
| GET /api/trash | 403 | 200 | 200 |
| GET /api/backup | 403 | 403 | 200 |
| PATCH /api/settings | 403 | allowed | allowed |
| PATCH /api/invoices/:id | 409 invoice_locked | 200 | 200 |
| DELETE /api/invoices/:id | 403 owner_only | 200 | 200 |
| POST /api/invoices/:id/payments | 200 | 200 | 200 |

The test accounts used for that table were deleted afterwards; the users table was
read back and no test account remained.

## What is built and proven live

- **Payments**: one dated row per payment (`invoice_payments`), status derived from
  the balance (مسددة / مسدد جزئي / مرسلة), never an overwritten total.
- **Customer invoice history**: `GET /api/contacts/:id`.
- **Archive search** by customer name, phone or invoice number.
- **Purchases at cost**: weighted-average cost proven 0 → 120 → 130 with stock 0 → 10 → 20.
- **Drawer per person per shift**, three methods (كاش، فودافون كاش، إنستاباي), every
  figure the sum of `drawer_moves`; nothing typed in.
- **Shift close (new)**: `تقفيل الوردية` on the drawer page opens a count step
  (المتوقع / المعدود / الفرق per method). The server refuses a close without all
  three counts (`422 count_required`), refuses a second close (`409 shift_closed`),
  and refuses one person closing another person's shift unless they are owner/admin
  (`403 owner_only`). After closing, the drawer page reads **الوردية مقفولة** and
  offers the report; a new shift opens at zero with the next shift number.
- **Shift report**: `/print/shift/<drawer id>?format=thermal|a4` — shift number, who
  opened and closed it, times, invoice count, sales, per-method sales, withdrawals,
  expected vs counted vs difference per method, signature line. Same numbers as:
  - `GET /api/drawers/:id/shift.xls` — a real sheet (one row per invoice + the
    per-method summary block), opens in Excel.
  - PDF: the print page's own print (browser "Save as PDF"). There is no separate
    PDF generator; Arabic in a generated PDF needs an embedded font, so the browser
    print path is the honest one.
- **Invoices list** = archive only, newest first (issue_date, created_at, number).
- **Users screen** (المستخدمون والصلاحيات): four fields only — الاسم، رقم التليفون،
  الدور، كلمة المرور — with the level matrix under the table. `/staff` (الفريق) no
  longer has its own menu entry and opens the same screen, so there is one place to
  add a person.
- **Name login** (new): the name is a login identifier, unique (a duplicate is
  refused with `409 name_taken`), and the password is typed by the admin, never
  generated and shown. Proven: created a person with the four fields, signed in with
  the name and the password (200), and the backup shows only `pbkdf2$…` for every
  account.
- **Drawer layout fix** (new): the three balance tiles stay inside the blue panel at
  every width (3 across, then 2+1, then 1), the movement rows wrap instead of
  clipping, and the count step collapses to two columns on a phone.

## Undone / unproven — say this plainly, do not call it done

1. **كاشير المحل (`cashier@nexora.demo`) is not in the users table.** It signed in
   earlier in this session; at 19:47 it was gone (the backup's users table lists only
   Mohamed and the test accounts). Either it was removed by a cleanup and the row is
   gone for good, or it never existed as a row and only an alias did. Recreating it
   needs the password from the vault entry "NEXORA CRM cashier (staging)"; a fresh
   row cannot take the old password back. **Ask before recreating.**
2. **Provisioning page for a new place** (path A: a database per place inside the
   same deployment, the place resolved from its link). Not started. Roughly a day.
3. **Physical printing** — the 80mm receipt and the A4 shift report are proven as
   rendered documents (screenshots), not on paper: no printer, no USB, no cash
   drawer kick, no barcode label on the XP-235B, no physical scanner has been tried.
   Firefox print path also unproven (Chrome only).
4. **Old-invoice import** waits on his export file and two answers: is the old total
   after discount or is discount its own line, and is the price per unit or per line.
5. **Invoice page toolbar** (asked 19:52): remove the `+ فاتورة جديدة` button from
   الفواتير (that page is display-only), replace it with one clear entry point to
   الكاشير, and fix the broken caption above the table (the counts are glued onto a
   sentence: "… 2 مدفوعة. 1 مرسلة"). Keep تصدير CSV, search and filters.
6. **Header controls** (asked 19:52): a visible عربي | EN toggle and a sign-out in the
   top bar, reachable at 390 wide; sign-out must end the session server-side and
   return to the login screen.
7. **Phone-width screenshots** of the drawer page at 390 are not yet taken; the CSS
   is in place but unverified visually at that width.
8. `INV-2026-1012` — a draft for 600 with no customer, not created by this agent.
   Restored after a permission test soft-deleted it; leave it alone, ask him what it is.

## Notes for whoever picks this up

- The Durable Object keeps a warm instance after a deploy: the first requests can hit
  the previous code. If a fresh route 404s or a new column looks missing, wait ~30s
  and retry before changing anything.
- A failed migration records `migration_error` in `settings` and stops the chain;
  read it before guessing.
- `invoices` has no `total` column; totals come from `invoice_items` via
  `invoiceMoney()`. Do not select `i.total`.
- Test data rule from the user: create what you need to prove something, prove it,
  then purge it and read the list back to confirm it is gone.
