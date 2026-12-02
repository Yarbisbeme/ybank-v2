-- Tests for I2: the ingestion pipeline (docs/arquitectura/06 §3). Run against a LOCAL database:
--   docker exec -i supabase_db_ybank-v2 psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/ingestion_pipeline.test.sql
-- Everything runs inside a transaction that is rolled back. Fictitious data.

BEGIN;

-- Other runs (E2E) leave emails in the shared local database; the counts below are over all of them.
DELETE FROM public.inbound_emails;

-- Start from an empty queue: other local runs (e2e of the review screens) may have left messages.
-- Undone by the ROLLBACK at the end, like everything else here.
SELECT pgmq.purge_queue('inbound_emails');

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

-- Expects the statement to fail; returns the error message.
CREATE FUNCTION pg_temp.fails(sql text, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sql;
  RAISE EXCEPTION 'FAIL %: expected an error', label;
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM LIKE 'FAIL %' THEN RAISE; END IF;
  RAISE NOTICE 'ok  % (%)', label, SQLERRM;
END $$;

CREATE FUNCTION pg_temp.queued() RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$ SELECT count(*) FROM pgmq.q_inbound_emails $$;

CREATE FUNCTION pg_temp.balance(p uuid) RETURNS numeric LANGUAGE sql AS $$
  SELECT current_balance FROM public.accounts WHERE id = p
$$;

CREATE FUNCTION pg_temp.as_user(p uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
$$;

CREATE FUNCTION pg_temp.result(p_status text, p_event jsonb DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('status', p_status, 'confidence', 0.95, 'parserVersion', 'core-test', 'bankId', 'demo-bank',
                            'templateId', 'purchase-v1', 'trace', '[]'::jsonb, 'event', p_event,
                            'reason', CASE WHEN p_status = 'ignored' THEN 'otp' END)
$$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'a@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'b@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, credit_limit, initial_balance, current_balance, last_4_digits) VALUES
  ('1e000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'Ahorro', 'savings', 'DOP', NULL, 50000, 50000, '1111'),
  ('1e000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a1', 'Visa RD$', 'credit_card', 'DOP', 30000, -9000, -9000, '2222'),
  ('1e000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000a1', 'Visa US$', 'credit_card', 'USD', NULL, -100, -100, '2222'),
  ('1e000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-0000000000b1', 'Ahorro de B', 'savings', 'DOP', NULL, 7000, 7000, '1111');
UPDATE public.accounts SET linked_card_id = '1e000000-0000-0000-0000-000000000002' WHERE id = '1e000000-0000-0000-0000-000000000003';

-- ---- Forwarding address ------------------------------------------------------------------
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
SET LOCAL ROLE authenticated;
CREATE TEMP TABLE alias_a AS SELECT public.my_ingestion_address() AS alias;
DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT alias ~ '^[a-z0-9]{12}$' FROM alias_a), true, 'alias is 12 random characters');
  PERFORM pg_temp.eq(public.my_ingestion_address(), (SELECT alias FROM alias_a), 'alias is stable');
END $$;
SELECT pg_temp.fails($$SELECT public.ingestion_receive('x', 'k', 'f', 's', now(), 'p')$$, 'users cannot inject emails');
SELECT pg_temp.fails($$SELECT public.ingest_bank_transaction(gen_random_uuid(), '{}')$$, 'users cannot ingest');
SELECT pg_temp.fails($$SELECT public.requeue_inbound_emails()$$, 'users cannot requeue');
RESET ROLE;
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
SET LOCAL ROLE authenticated;
CREATE TEMP TABLE alias_b AS SELECT public.my_ingestion_address() AS alias;
RESET ROLE;
GRANT SELECT ON alias_a, alias_b TO PUBLIC;
RESET ROLE;

-- ---- Receiving (service role) -------------------------------------------------------------
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SET LOCAL ROLE service_role;
CREATE TEMP TABLE got AS
  SELECT 'm1' AS k, r.* FROM alias_a, public.ingestion_receive(alias_a.alias, 'm1@demo-bank.test', 'Alertas@Demo-Bank.test', 'Consumo', now(), 'raw/m1.eml') r;
INSERT INTO got SELECT 'm1-again', r.* FROM alias_a, public.ingestion_receive(upper(alias_a.alias), 'm1@demo-bank.test', 'alertas@demo-bank.test', 'Consumo', now(), 'raw/m1.eml') r;
INSERT INTO got SELECT 'unknown', r.* FROM public.ingestion_receive('nadie0000000', 'm9@demo-bank.test', 'x', 's', now(), 'raw/m9.eml') r;
DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT is_new FROM got WHERE k = 'm1'), true, 'first delivery is new');
  PERFORM pg_temp.eq((SELECT is_new FROM got WHERE k = 'm1-again'), false, 'repeated delivery is recognised');
  PERFORM pg_temp.eq((SELECT email_id FROM got WHERE k = 'm1-again'), (SELECT email_id FROM got WHERE k = 'm1'), 'repeated delivery returns the same email');
  PERFORM pg_temp.eq((SELECT count(*) FROM got WHERE k = 'unknown'), 0::bigint, 'unknown alias is not accepted');
  PERFORM pg_temp.eq((SELECT from_address FROM public.inbound_emails e JOIN got ON got.email_id = e.id WHERE k = 'm1'), 'alertas@demo-bank.test', 'sender stored lowercase');
END $$;

CREATE TEMP TABLE batch AS SELECT * FROM public.ingestion_read_batch(10, 30);
DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM batch), 1::bigint, 'one message queued, not two');
  PERFORM pg_temp.eq((SELECT attempt FROM batch), 1, 'first attempt');
  PERFORM pg_temp.eq((SELECT storage_path FROM batch), 'raw/m1.eml', 'worker gets the raw email path');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.ingestion_read_batch(10, 30)), 0::bigint, 'message invisible while being processed');
END $$;

-- ---- Recording ------------------------------------------------------------------------------
-- USD purchase on the dual card: goes to the USD side only.
DO $$
DECLARE
  v_email uuid := (SELECT email_id FROM batch);
  v_msg bigint := (SELECT msg_id FROM batch);
  v text;
BEGIN
  v := public.ingest_bank_transaction(v_email, pg_temp.result('parsed',
         '{"eventType":"purchase","amount":"25.50","currency":"USD","occurredOn":"2026-11-25","accountLast4":"2222","merchant":"Tienda Demo"}'), v_msg);
  PERFORM pg_temp.eq(v, 'recorded', 'confident purchase is recorded');
  PERFORM pg_temp.eq(pg_temp.balance('1e000000-0000-0000-0000-000000000003'), -125.50, 'USD card owes 25.50 more');
  PERFORM pg_temp.eq(pg_temp.balance('1e000000-0000-0000-0000-000000000002'), -9000::numeric, 'DOP side untouched');
  PERFORM pg_temp.eq((SELECT t.user_id::text || ' ' || t.type || ' ' || t.description || ' ' || t.date
                      FROM public.transactions t JOIN public.inbound_emails e ON e.transaction_id = t.id WHERE e.id = v_email),
                     '00000000-0000-0000-0000-0000000000a1 expense Tienda Demo 2026-11-25', 'movement belongs to the email owner');
  PERFORM pg_temp.eq((SELECT parser_version || ' ' || template_id || ' ' || confidence FROM public.inbound_emails WHERE id = v_email),
                     'core-test purchase-v1 0.950', 'parser version and template kept');
  PERFORM pg_temp.eq(pg_temp.queued(), 0::bigint, 'message acknowledged with the record');

  -- Same email again (late redelivery): nothing new.
  v := public.ingest_bank_transaction(v_email, pg_temp.result('parsed',
         '{"eventType":"purchase","amount":"25.50","currency":"USD","occurredOn":"2026-11-25","accountLast4":"2222"}'));
  PERFORM pg_temp.eq(v, 'recorded', 'reprocessing a recorded email is a no-op');
  PERFORM pg_temp.eq(pg_temp.balance('1e000000-0000-0000-0000-000000000003'), -125.50, 'no duplicate movement');
END $$;

-- Helper: receive + ingest in one go, returns the final status.
CREATE FUNCTION pg_temp.ingest(p_key text, p_result jsonb, p_alias_table text DEFAULT 'alias_a') RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_alias text; v_id uuid;
BEGIN
  EXECUTE format('SELECT alias FROM %I', p_alias_table) INTO v_alias;
  SELECT r.email_id INTO v_id FROM public.ingestion_receive(v_alias, p_key, 'alertas@demo-bank.test', 's', now(), 'raw/' || p_key) r;
  RETURN public.ingest_bank_transaction(v_id, p_result);
END $$;

DO $$
DECLARE v text;
BEGIN
  -- Transfer received: to A's account 1111, never to B's account with the same digits.
  v := pg_temp.ingest('m2', pg_temp.result('parsed', '{"eventType":"transfer_in","amount":"1000","currency":"DOP","occurredOn":"2026-11-26","accountLast4":"1111","counterpartyName":"Juan Demo"}'));
  PERFORM pg_temp.eq(v, 'recorded', 'transfer received recorded');
  PERFORM pg_temp.eq(pg_temp.balance('1e000000-0000-0000-0000-000000000001'), 51000::numeric, 'A account credited');
  PERFORM pg_temp.eq(pg_temp.balance('1e000000-0000-0000-0000-000000000009'), 7000::numeric, 'B account with same digits untouched');

  -- Card payment from the bank account to the DOP card: own card payment.
  v := pg_temp.ingest('m3', pg_temp.result('parsed', '{"eventType":"card_payment","amount":"2000","currency":"DOP","occurredOn":"2026-11-26","accountLast4":"2222","counterpartyLast4":"1111"}'));
  PERFORM pg_temp.eq(v, 'recorded', 'card payment recorded (email from the card)');
  PERFORM pg_temp.eq((SELECT t.transfer_kind FROM public.transactions t JOIN public.inbound_emails e ON e.transaction_id = t.id WHERE e.dedupe_key = 'm3'),
                     'own_credit_card_payment', 'classified as own card payment');
  PERFORM pg_temp.eq(pg_temp.balance('1e000000-0000-0000-0000-000000000002'), -7000::numeric, 'DOP card debt reduced');
  PERFORM pg_temp.eq(pg_temp.balance('1e000000-0000-0000-0000-000000000001'), 48996::numeric, 'bank account pays 2000 + 0.2% DGII, like a manual payment');

  -- Unknown account: review, with the reason, nothing recorded.
  v := pg_temp.ingest('m4', pg_temp.result('parsed', '{"eventType":"purchase","amount":"300","currency":"DOP","occurredOn":"2026-11-26","accountLast4":"9999"}'));
  PERFORM pg_temp.eq(v, 'needs_review', 'unknown account goes to review');
  PERFORM pg_temp.eq((SELECT reason LIKE '%9999%' AND transaction_id IS NULL FROM public.inbound_emails WHERE dedupe_key = 'm4'), true, 'reason names the digits');

  -- Currency the account does not hold (DOP debit used abroad): review, never the wrong amount.
  v := pg_temp.ingest('m5', pg_temp.result('parsed', '{"eventType":"purchase","amount":"20","currency":"USD","occurredOn":"2026-11-26","accountLast4":"1111"}'));
  PERFORM pg_temp.eq(v, 'needs_review', 'currency mismatch goes to review');
  PERFORM pg_temp.eq(pg_temp.balance('1e000000-0000-0000-0000-000000000001'), 48996::numeric, 'balance unchanged by the doubtful email');

  -- Malformed event that slipped through: review, not an error for the worker.
  v := pg_temp.ingest('m6', pg_temp.result('parsed', '{"eventType":"purchase","amount":"abc","currency":"DOP","occurredOn":"2026-11-26","accountLast4":"1111"}'));
  PERFORM pg_temp.eq(v, 'needs_review', 'malformed amount goes to review');

  -- Parser verdicts other than parsed are stored as they are.
  PERFORM pg_temp.eq(pg_temp.ingest('m7', pg_temp.result('ignored')), 'ignored', 'ignored kept');
  PERFORM pg_temp.eq((SELECT reason FROM public.inbound_emails WHERE dedupe_key = 'm7'), 'otp', 'ignored keeps its reason');
  PERFORM pg_temp.eq(pg_temp.ingest('m8', pg_temp.result('unknown_template')), 'unknown_template', 'unknown template kept');
  PERFORM pg_temp.eq(pg_temp.ingest('m9', pg_temp.result('needs_review', '{"eventType":"purchase","amount":"10","currency":"DOP","occurredOn":"2026-11-26","accountLast4":"1111"}')),
                     'needs_review', 'low confidence never recorded');
  PERFORM pg_temp.eq(pg_temp.balance('1e000000-0000-0000-0000-000000000001'), 48996::numeric, 'still unchanged');
END $$;
SELECT pg_temp.eq(public.ingest_bank_transaction((SELECT id FROM public.inbound_emails WHERE dedupe_key = 'm1@demo-bank.test'), '{"status":"x"}'), 'recorded', 'a recorded email is left as it is, whatever arrives');

-- Dead letter: a message that keeps failing is marked failed.
DO $$
DECLARE v_alias text := (SELECT alias FROM alias_a); i int;
BEGIN
  PERFORM public.ingestion_receive(v_alias, 'm10', 'alertas@demo-bank.test', 's', now(), 'raw/m10');
  FOR i IN 1..3 LOOP PERFORM public.ingestion_read_batch(10, 0, 2); END LOOP;
  PERFORM pg_temp.eq((SELECT status || ' ' || reason FROM public.inbound_emails WHERE dedupe_key = 'm10'), 'failed too many attempts', 'dead letter after max attempts');
  PERFORM pg_temp.eq(pg_temp.queued(), 0::bigint, 'dead letter leaves the queue');
END $$;
RESET ROLE;

-- ---- Review queue (the user) ---------------------------------------------------------------
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.inbound_emails), 0::bigint, 'B sees none of A''s emails');
END $$;
SELECT pg_temp.fails($$SELECT public.dismiss_inbound_email((SELECT e.id FROM public.inbound_emails e LIMIT 1))$$, 'nothing to dismiss for B');
RESET ROLE;
-- B cannot resolve A's email even knowing its id.
CREATE TEMP TABLE m4 AS SELECT id FROM public.inbound_emails WHERE dedupe_key = 'm4';
GRANT SELECT ON m4 TO authenticated;
SET LOCAL ROLE authenticated;
SELECT pg_temp.fails($$SELECT public.dismiss_inbound_email((SELECT id FROM m4))$$, 'B cannot resolve A''s email');
RESET ROLE;

SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
SET LOCAL ROLE authenticated;
SELECT pg_temp.fails($$UPDATE public.inbound_emails SET status = 'recorded'$$, 'status cannot be edited directly');
SELECT pg_temp.fails($$SELECT storage_path FROM public.inbound_emails$$, 'raw email path is not readable');
DO $$
DECLARE v uuid;
BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.inbound_emails WHERE status IN ('needs_review', 'unknown_template', 'failed')), 6::bigint, 'A sees the review queue');
  v := public.confirm_inbound_email((SELECT id FROM m4),
         '{"type":"expense","account_id":"1e000000-0000-0000-0000-000000000001","amount":300,"date":"2026-11-26","description":"Corregido"}');
  PERFORM pg_temp.eq((SELECT status FROM public.inbound_emails WHERE id = (SELECT id FROM m4)), 'recorded', 'confirmed from review');
  PERFORM pg_temp.eq((SELECT transaction_id FROM public.inbound_emails WHERE id = (SELECT id FROM m4)), v, 'linked to the movement');
  PERFORM pg_temp.eq(pg_temp.balance('1e000000-0000-0000-0000-000000000001'), 48696::numeric, 'balance updated once');
  PERFORM public.dismiss_inbound_email((SELECT id FROM public.inbound_emails WHERE dedupe_key = 'm8'));
  PERFORM pg_temp.eq((SELECT status FROM public.inbound_emails WHERE dedupe_key = 'm8'), 'dismissed', 'dismissed from review');
END $$;
SELECT pg_temp.fails($$SELECT public.confirm_inbound_email((SELECT id FROM m4), '{"type":"expense","account_id":"1e000000-0000-0000-0000-000000000001","amount":300,"date":"2026-11-26"}')$$,
                     'second confirmation fails');
DO $$ BEGIN
  PERFORM pg_temp.eq(pg_temp.balance('1e000000-0000-0000-0000-000000000001'), 48696::numeric, 'and its movement is rolled back');
END $$;
RESET ROLE;

-- ---- Reprocessing ------------------------------------------------------------------------
SET LOCAL ROLE service_role;
SELECT pg_temp.fails($$SELECT public.requeue_inbound_emails(ARRAY['recorded'])$$, 'recorded emails are never requeued');
DO $$ BEGIN
  PERFORM pg_temp.eq(public.requeue_inbound_emails(), 4, 'pending emails requeued (6 minus one confirmed and one dismissed)');
  PERFORM pg_temp.eq(pg_temp.queued(), 4::bigint, 'one message each');
END $$;
RESET ROLE;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint, 'every balance matches its history');
END $$;

ROLLBACK;
