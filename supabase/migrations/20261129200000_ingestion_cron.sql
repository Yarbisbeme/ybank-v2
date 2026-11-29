-- I3: every minute, wake the process-emails Edge Function when there is work (doc 06 §3).
-- The function URL and its credential live in Vault (per environment, never in the repo):
--   select vault.create_secret('<https://<ref>.supabase.co/functions/v1/process-emails>', 'ingest_process_url');
--   select vault.create_secret('<same value as the INGEST_CRON_SECRET function secret>', 'ingest_cron_secret');
-- Without them the tick does nothing, so a fresh or local database is unaffected.

CREATE EXTENSION IF NOT EXISTS pg_net;
CREATE EXTENSION IF NOT EXISTS pg_cron;

-- Returns the pg_net request id, or NULL when nothing was sent (empty queue or not configured).
CREATE FUNCTION public.ingestion_tick()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_url text;
  v_secret text;
BEGIN
  -- Only visible messages count: one being processed (inside its visibility timeout) is not work.
  IF NOT EXISTS (SELECT 1 FROM pgmq.q_inbound_emails q WHERE q.vt <= clock_timestamp()) THEN
    RETURN NULL;
  END IF;
  SELECT s.decrypted_secret INTO v_url FROM vault.decrypted_secrets s WHERE s.name = 'ingest_process_url';
  SELECT s.decrypted_secret INTO v_secret FROM vault.decrypted_secrets s WHERE s.name = 'ingest_cron_secret';
  IF v_url IS NULL OR v_secret IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN net.http_post(
    url := v_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret, 'Content-Type', 'application/json'),
    timeout_milliseconds := 60000
  );
END $$;

REVOKE ALL ON FUNCTION public.ingestion_tick() FROM PUBLIC, anon, authenticated, service_role;

SELECT cron.schedule('ingestion-process-emails', '* * * * *', 'SELECT public.ingestion_tick()');
