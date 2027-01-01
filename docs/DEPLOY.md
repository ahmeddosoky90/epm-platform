# Free hosting: Render + Supabase + Gmail, run from GitHub Actions

The app runs as one Docker container on Render's free web service. Supabase holds the database and uploaded files, a Supabase function sends email through Gmail, and GitHub Actions builds, deploys and operates everything. No service in this setup needs a credit card.

```
Browser ──HTTPS/WSS──▶ Render free web service (server.ts: Next.js + SSH gateway)
                          ├──▶ Supabase Postgres (session pooler)
                          ├──▶ Supabase Storage (S3 API, bucket "epm-files")
                          └──▶ Supabase function "send-mail" (HTTPS) ──▶ Gmail
GitHub Actions ──▶ migrations, Render API (create, configure, deploy, logs), health ping, reminders, backups
```

## Secrets

Add these under **Settings → Secrets and variables → Actions**. They are the only values anyone types.

| Secret | Value |
| --- | --- |
| `RENDER_API_KEY` | Render → Account Settings → API Keys |
| `SUPABASE_DB_URL` | Supabase → Connect → **Session pooler** string (port 5432), with the database password filled in |
| `STORAGE_S3_ACCESS_KEY` / `STORAGE_S3_SECRET_KEY` | Supabase → Project Settings → Storage → S3 Connection → New access key |
| `ADMIN_EMAIL` | The first administrator's email |
| `ADMIN_PASSWORD` | Their first password (at least 10 characters). Optional when email is set up: without it they are emailed a set-password link instead |
| `BREVO_API_KEY` | Optional, used instead of Gmail when set. Brevo → SMTP & API → API Keys |
| `MAIL_FROM` | Needed with `BREVO_API_KEY`: a sender address verified in Brevo |

The first deploy generates `APP_ENCRYPTION_KEY`, `CRON_SECRET`, `BACKUP_PASSPHRASE`, `EDGE_PROXY_KEY` and `HEALTH_TOKEN` and stores them only as Render environment variables. Later deploys never change them. Copy `BACKUP_PASSPHRASE` and `APP_ENCRYPTION_KEY` somewhere safe outside Render: you need them to restore a backup.

The S3 endpoint, region and project are worked out from `SUPABASE_DB_URL`, so they need no secrets.

## Email

The app stores each message in the `MailOutbox` table and calls the `send-mail` function with its id. The function (`supabase/functions/send-mail`) deletes the row and sends the message through Gmail on port 465.

1. Turn on 2-Step Verification for the Gmail account, then create an app password at <https://myaccount.google.com/apppasswords>.
2. In Supabase → Edge Functions → Secrets, set `GMAIL_USER` to the Gmail address and `GMAIL_APP_PASSWORD` to the app password.
3. Deploy the function with JWT verification off (it accepts only the one-time id of a stored message): `supabase functions deploy send-mail --no-verify-jwt`.

`MAIL_RELAY: "on"` in `deploy.yml` and `ops.yml` points the app at the function. To check it, use *Mail & files → Send test email*.

## Public address

Many networks in Egypt cannot connect to Render's addresses (measured on 2026-12-31: most TCP connections timed out, while Cloudflare worked). A small Cloudflare Worker, `edge/worker.js`, gives the app an address on `workers.dev` and passes each request on to Render, including the SSH WebSocket.

- Setup: create a free Cloudflare account, open **Workers & Pages** once so the account gets its `workers.dev` name, create an API token with the **Edit Cloudflare Workers** permissions, and save it as the `CLOUDFLARE_API_TOKEN` secret and the account ID as `CLOUDFLARE_ACCOUNT_ID`.
- The address is https://pmo.adosoky.workers.dev. It is also `APP_URL_OVERRIDE` in `deploy.yml` and `ops.yml`, so emailed links use it. The Render address keeps working for networks that can reach it.
- `edge.yml` publishes the Worker after each successful deploy. `/edge-check` on its address answers without contacting Render, which shows whether a network can reach Cloudflare.
- The Worker passes on the visitor's address and the public host name. The app trusts them only with `EDGE_PROXY_KEY`, which is generated on Render and copied to the Worker by `edge.yml`. To replace it, run `ops.yml` with `rotate-edge-key` and then `deploy.yml`.

## Workflows

| Workflow | When | What it does |
| --- | --- | --- |
| `ci.yml` | Every pull request and push to `main` | Typecheck, migrate and seed a throwaway Postgres, tests, build |
| `deploy.yml` | Push to `main`, or run by hand | Migrate Supabase → create the bucket if needed → create or update the Render service and its settings → deploy this commit and wait for `/api/health` → full health check → create the first administrator if there are no users yet |
| `cron.yml` | Every 10 minutes; reminders at minute 7 of each hour | Health ping (keeps the free service awake and the Supabase project active), `POST /api/jobs/reminders` |
| `ops.yml` | By hand | `status`, `health` (results without details), `logs` (outline only; messages are in the [system log](OPERATIONS.md)), `restart`, `rollback`, `migrate`, `sync-settings`, `rotate-edge-key`, `admin-access` (reset the admin's password from `ADMIN_PASSWORD`, or email a set-password link) |
| `backup.yml` | Nightly 01:40 UTC, or by hand | `pg_dump` encrypted with `BACKUP_PASSPHRASE`, kept 30 days as an artifact |

The repository is public, so Actions logs are public. The scripts mask every secret, never print set-password links, and redact emails, IP addresses and tokens from app logs.

`scripts/render.mjs` holds all Render API calls; run it with no arguments to see its commands.

## Free-tier limits

- **Sleep:** Render stops a free service after 15 minutes without traffic, and it takes about a minute to wake. The 10-minute ping usually prevents this, but GitHub can delay scheduled runs.
- **Memory:** 512 MB. The app idles at about 270 MB; `NODE_OPTIONS=--max-old-space-size=384` is set.
- **No SMTP:** Render's free tier blocks ports 25, 465 and 587, so the app cannot reach a mail server itself. Email goes through a Supabase function over HTTPS (see Email).
- **No RDP in the browser:** that needs an always-on `guacd` service. `.rdp` download and SSH work.
- **Supabase:** 500 MB database and 1 GB files. A project with no activity for 7 days is paused; the health ping prevents that.
- **Disk:** Render's disk is wiped on every deploy, which is why files live in Supabase Storage.
- **Builds:** Render builds the Dockerfile itself; free accounts have a monthly build-minute allowance.

## Restore a backup

```bash
gpg --batch --passphrase "$BACKUP_PASSPHRASE" -d epm-YYYYMMDD-HHMM.dump.gpg > epm.dump
pg_restore --clean --if-exists --no-owner -d "$SUPABASE_DB_URL" epm.dump
```

## Upgrading off the free tier

Render's paid instance removes sleep and unblocks SMTP, and Supabase Pro adds daily backups. Neither needs code changes. To run in-browser RDP, add a `guacd` private service and set `GUACD_HOST`.
