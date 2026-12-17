-- An email too big to be read (doc 06 §3.2, O1 and O3): a notice for the person, never a movement.
-- Run against a LOCAL database only; rolled back. Fictitious data.
BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

INSERT INTO auth.users (id, email) VALUES ('0e000000-0000-0000-0000-000000000001', 'oversized@test.local');
INSERT INTO public.ingestion_addresses (user_id, alias) VALUES ('0e000000-0000-0000-0000-000000000001', 'zz0versized1')
ON CONFLICT (user_id) DO UPDATE SET alias = EXCLUDED.alias;

CREATE TEMP TABLE got AS
SELECT * FROM public.ingestion_receive('zz0versized1', 'big1@demo-bank.test', 'alertas@demo-bank.test', 'Estado de cuenta', now(), 'zz0versized1/a.eml');

SELECT pg_temp.eq(
  public.ingest_bank_transaction((SELECT email_id FROM got),
    '{"status":"needs_review","bankId":"qik","confidence":0,"parserVersion":"core-0.7.0","reason":"email_too_large","trace":[]}'::jsonb),
  'needs_review', 'O1 it waits in the inbox');
SELECT pg_temp.eq((SELECT reason_code FROM public.inbound_emails WHERE id = (SELECT email_id FROM got)), 'email_too_large', 'O1 with its own reason');
SELECT pg_temp.eq((SELECT bank_id FROM public.inbound_emails WHERE id = (SELECT email_id FROM got)), 'qik', 'O1 and its bank');
SELECT pg_temp.eq((SELECT count(*) FROM public.transactions WHERE user_id = '0e000000-0000-0000-0000-000000000001'), 0::bigint, 'O1 no movement');

SELECT pg_temp.eq(
  (SELECT is_new FROM public.ingestion_receive('zz0versized1', 'big1@demo-bank.test', 'alertas@demo-bank.test', 'Estado de cuenta', now(), 'zz0versized1/a.eml')),
  false, 'O3 delivered twice, one notice');

ROLLBACK;
