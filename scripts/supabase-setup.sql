-- Run by deploy.yml with psql -v render_url=… -v health_token=… -v cron_secret=… . Safe to run again.
-- Supabase calls the app on a schedule (pg_cron and pg_net). The tokens are stored encrypted in Supabase Vault and read when a call is made.

SELECT vault.create_secret(v, n) FROM (VALUES ('health_token', :'health_token'), ('cron_secret', :'cron_secret')) t(n, v)
WHERE NOT EXISTS (SELECT 1 FROM vault.secrets s WHERE s.name = n);
SELECT vault.update_secret(s.id, v) FROM (VALUES ('health_token', :'health_token'), ('cron_secret', :'cron_secret')) t(n, v)
JOIN vault.decrypted_secrets s ON s.name = n WHERE s.decrypted_secret <> v;

-- cron.schedule replaces the job that has the same name.
-- Every 10 minutes: keeps the free Render service awake.
SELECT cron.schedule('keep-lumen-pmo-awake', '*/10 * * * *',
  format('select net.http_get(url := %L, timeout_milliseconds := 90000)', :'render_url' || '/api/health'));
-- Every hour, at minute 7: due-date and approval reminders.
SELECT cron.schedule('lumen-pmo-reminders', '7 * * * *',
  format('select net.http_post(url := %L, headers := jsonb_build_object(''Content-Type'', ''application/json'', ''Authorization'', ''Bearer '' || (select decrypted_secret from vault.decrypted_secrets where name = ''cron_secret'')), timeout_milliseconds := 90000)', :'render_url' || '/api/jobs/reminders'));
