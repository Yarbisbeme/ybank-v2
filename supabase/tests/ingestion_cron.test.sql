-- Tests for the ingestion tick (I3). Run against a LOCAL database:
--   docker exec -i supabase_db_ybank-v2 psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/ingestion_cron.test.sql
-- Rolled back. Fictitious URL and secret.

BEGIN;

-- Start from an empty queue and no stale raw files left by other local runs.
-- Undone by the ROLLBACK at the end, like everything else here.
SELECT pgmq.purge_queue('inbound_emails');
UPDATE public.inbound_emails SET storage_path = NULL WHERE status IN ('recorded', 'dismissed', 'ignored');

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM cron.job WHERE jobname = 'ingestion-process-emails' AND schedule = '* * * * *'), 1::bigint, 'scheduled every minute');
  PERFORM pg_temp.eq(public.ingestion_tick(), NULL::bigint, 'empty queue: no request');
END $$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000c1', 'c@test.local');
INSERT INTO public.ingestion_addresses (user_id, alias) VALUES ('00000000-0000-0000-0000-0000000000c1', 'cccccccccccc');
SELECT public.ingestion_receive('cccccccccccc', 'c1@test', 'x@test', 's', now(), 'c/1.eml');

DO $$ BEGIN
  PERFORM pg_temp.eq(public.ingestion_tick(), NULL::bigint, 'work but not configured: no request');
END $$;

SELECT vault.create_secret('http://127.0.0.1:1/functions/v1/process-emails', 'ingest_process_url');
SELECT vault.create_secret('fake-cron-secret', 'ingest_cron_secret');

DO $$
DECLARE v bigint := public.ingestion_tick();
BEGIN
  PERFORM pg_temp.eq(v IS NOT NULL, true, 'work and configured: one request');
  PERFORM pg_temp.eq((SELECT r.headers->>'Authorization' FROM net.http_request_queue r WHERE r.id = v), 'Bearer fake-cron-secret', 'sends the cron credential');
  PERFORM pg_temp.eq((SELECT r.url FROM net.http_request_queue r WHERE r.id = v), 'http://127.0.0.1:1/functions/v1/process-emails', 'to the configured URL');
  -- While the message is being processed (inside its visibility timeout) there is no new work.
  PERFORM public.ingestion_read_batch(10, 120);
  PERFORM pg_temp.eq(public.ingestion_tick(), NULL::bigint, 'message in flight: no second request');
END $$;

SET LOCAL ROLE service_role;
DO $$ BEGIN
  PERFORM public.ingestion_tick();
  RAISE EXCEPTION 'FAIL: service role could run the tick';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'ok  only the database (cron) runs the tick';
END $$;
RESET ROLE;

ROLLBACK;
