-- Tests for the Gmail forwarding confirmation link (doc 06 §3.3). Run against a LOCAL database:
--   docker exec -i supabase_db_ybank-v2 psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/gmail_confirmation_url.test.sql
-- Rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

CREATE FUNCTION pg_temp.ingest(p_key text, p_status text, p_url text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  SELECT r.email_id INTO v_id FROM public.ingestion_receive('g1g1g1g1g1g1', p_key, 'forwarding-noreply@google.com', 's', now(), 'raw/' || p_key) r;
  PERFORM public.ingest_bank_transaction(v_id, jsonb_build_object('status', p_status, 'confidence', 1, 'parserVersion', 'core-test',
    'bankId', 'gmail', 'templateId', 'forwarding-confirmation', 'reason', 'gmail_forwarding_confirmation',
    'trace', '[]'::jsonb, 'actionUrl', p_url));
  RETURN (SELECT confirmation_url FROM public.inbound_emails WHERE id = v_id);
END $$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000a8', 'a8@test.local'),
  ('00000000-0000-0000-0000-0000000000b8', 'b8@test.local');
INSERT INTO public.ingestion_addresses (user_id, alias) VALUES ('00000000-0000-0000-0000-0000000000a8', 'g1g1g1g1g1g1');

SET LOCAL ROLE service_role;
DO $$ BEGIN
  PERFORM pg_temp.eq(pg_temp.ingest('k1', 'ignored', 'https://mail-settings.google.com/mail/vf-DEMO'),
                     'https://mail-settings.google.com/mail/vf-DEMO', 'Google confirmation link stored');
  PERFORM pg_temp.eq(pg_temp.ingest('k2', 'ignored', 'https://mail.google.com/mail/vf-DEMO'),
                     'https://mail.google.com/mail/vf-DEMO', 'mail.google.com also accepted');
  PERFORM pg_temp.eq(pg_temp.ingest('k3', 'ignored', 'https://evil.test/mail/vf-DEMO'), NULL::text, 'foreign host not stored');
  PERFORM pg_temp.eq(pg_temp.ingest('k4', 'ignored', 'https://mail-settingsXgoogle.com/mail/vf-DEMO'), NULL::text, 'look-alike host not stored');
  PERFORM pg_temp.eq(pg_temp.ingest('k5', 'ignored', 'https://mail-settings.google.com.evil.test/mail/x'), NULL::text, 'google.com as a prefix not stored');
  PERFORM pg_temp.eq(pg_temp.ingest('k6', 'ignored', 'http://mail-settings.google.com/mail/vf-DEMO'), NULL::text, 'plain http not stored');
  PERFORM pg_temp.eq(pg_temp.ingest('k7', 'unknown_template', 'https://mail-settings.google.com/mail/vf-DEMO'), NULL::text, 'only on ignored emails');
END $$;
RESET ROLE;

-- Even a direct write cannot store a foreign link (the column has the same check).
DO $$ BEGIN
  UPDATE public.inbound_emails SET confirmation_url = 'https://evil.test/mail/x' WHERE dedupe_key = 'k1';
  RAISE EXCEPTION 'FAIL: a foreign link was stored';
EXCEPTION WHEN check_violation THEN
  RAISE NOTICE 'ok  column check refuses foreign links';
END $$;

-- Only the owner reads it.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a8","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(confirmation_url) FROM public.inbound_emails), 2::bigint, 'the owner reads the links');
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b8","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.inbound_emails), 0::bigint, 'another user sees nothing');
END $$;
RESET ROLE;

ROLLBACK;
