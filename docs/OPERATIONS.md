# Operations: health check and system log

## Is something wrong?

| Where | Who can read it | What it says |
| --- | --- | --- |
| `GET /api/health` | Anyone | `ok` or `fail` for the app and its database. Render and the keep-awake job call it. |
| `GET /api/health/details` | `Authorization: Bearer $HEALTH_TOKEN`, or a platform administrator's session | Every check below, and the errors of the last 24 hours grouped with a reference. Returns 503 when a check fails. |
| Administration → System | Platform administrators | The same report, and the system log with search |
| Ops workflow, `health` | Anyone (public repository) | Check names and results only, without details |

Each check is `ok`, `warn` (works, needs attention), `fail`, `off` (not set up) or `unknown` (the database is down, so it was not checked).

| Check | What it does |
| --- | --- |
| Database | Runs a query; size against `DATABASE_MAX_MB` |
| Database migrations | Every migration in the code is applied and none stopped halfway |
| Database tables | Every table and column the code expects exists |
| Encryption | The key works and reads the passwords already stored |
| File storage | Writes a small file and reads it back |
| Email | The mail service accepts our sign-in or has its settings; messages that failed in 24 hours. Sends nothing. |
| Public address | Opens `APP_URL` from outside, through Cloudflare |
| Scheduled jobs | The hourly reminders job ran in the last 3 hours |
| Remote desktop | `guacd` answers, when `GUACD_HOST` is set |
| Settings | Needed environment variables are present |
| Server | Memory, uptime, and how long the process was too busy to answer |
| Restarts | Crashes, and processes that were killed without a normal stop |
| Errors, Speed | Errors, slow requests and slow queries recorded in the system log |

Add a check for every new dependency in `src/lib/services/health.ts`.

### Asking for the report from the database

The deploy workflow puts `HEALTH_TOKEN` in Supabase Vault, so anyone with access to the database can get the full report without it passing through a public log. The call runs in the background; read the answer a few seconds later.

```sql
select net.http_get(
  url := 'https://lumen-pmo.onrender.com/api/health/details',
  headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'health_token')),
  timeout_milliseconds := 60000) as id;
select status_code, content, error_msg from net._http_response where id = <id>;
```

## Scheduled jobs

Supabase runs them with `pg_cron`, because GitHub starts scheduled workflows hours late. `scripts/supabase-setup.sql` defines them, and every deploy applies it.

| Job | When | What it does |
| --- | --- | --- |
| `keep-lumen-pmo-awake` | Every 10 minutes | Calls `/api/health`, so the free Render service does not sleep |
| `lumen-pmo-reminders` | Minute 7 of every hour | Calls `POST /api/jobs/reminders` with `CRON_SECRET` from Supabase Vault: due-date and approval reminders, and the clean-up of the system log |

The answers of the last hours are in `net._http_response`. To run the reminders now, run the command stored in the job:

```sql
select command from cron.job where jobname = 'lumen-pmo-reminders';
```

## System log

`src/lib/log.ts` writes one JSON line per entry to stdout. Warnings, errors, server starts and stops, and job runs are also saved in the `SystemLog` table for 30 days (20,000 entries at most, 60 a minute), so they survive restarts.

**Tracing an error.** Every response has an `X-Request-Id` header. When something fails, the user sees it as the reference in the message. Search for it in Administration → System, or:

```sql
select * from "SystemLog" where "requestId" = '<reference>' or data->>'digest' = '<reference>' order by "createdAt";
```

| Event | Meaning |
| --- | --- |
| `http.request`, `http.slow` | One request with status and duration. Only slow ones (`SLOW_REQUEST_MS`) are saved. |
| `api.unhandled` | An API call failed with an unexpected error |
| `api.failed` | An API call failed because another system did (502, 503) |
| `page.unhandled` | A page failed to render. `data.digest` is the reference on the error page. |
| `client.error` | JavaScript failed in someone's browser |
| `db.slow_query`, `db.error` | A query slower than `SLOW_QUERY_MS`; an error from the database (printed only) |
| `mail.failed`, `mail.not_configured` | An email was not sent |
| `tech.connect_failed` | An SSH or RDP connection failed |
| `job.reminders` | The scheduled job ran |
| `server.started`, `server.stopping`, `server.crashed`, `server.unhandled_rejection` | Life of the process |
| `log.dropped` | More than 60 entries in a minute; the rest were only printed |

**Writing entries.** `log.error("area.what_happened", { ids }, error)`. Use `log`, never `console`. Pass ids, not names or contents. Passwords, tokens, email addresses and the values in database errors are removed automatically, as a second line of defence.

`AuditLog` is separate: it records what people did, belongs to a workspace and cannot be changed.
