# NEXORA CRM

Bilingual (EN/AR) CRM workspace: contacts, leads, pipeline, inbox, tasks, calendar, invoices,
website orders and staff — built on Cloudflare Workers with a SQLite-backed Durable Object.

## Stack

- Cloudflare Worker (`worker/index.ts`) serving the SPA plus a JSON API under `/api`
- Durable Object `Database` (`worker/db.ts`) holding the workspace SQLite database
- React + Vite front end (`src/`), hand-written CSS design system, self-hosted fonts
- Session auth with PBKDF2-SHA256 password hashing (HttpOnly cookie)

## Local

```bash
npm install
npm run build     # builds the SPA into dist/
npx wrangler dev  # runs the worker + assets locally
```

## Deploy

```bash
CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... npm run deploy
```

Staging runs at `nexora-crm-staging.morida12112000.workers.dev` (noindex).

## Demo data

Settings → Demo data loads a synthetic dataset (every row `is_demo = 1`, addresses on `example.com`).
The same screen deletes it in one click.
