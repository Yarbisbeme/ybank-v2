-- Tests for I4c: learning a debit card's digits for an account. Run against a LOCAL database:
--   docker exec -i supabase_db_ybank-v2 psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/account_digit_aliases.test.sql
-- Rolled back. Fictitious data. Account ...1111 (DOP) has a debit card ending in 7777.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

CREATE FUNCTION pg_temp.fails(sql text, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sql;
  RAISE EXCEPTION 'FAIL %: expected an error', label;
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM LIKE 'FAIL %' THEN RAISE; END IF;
  RAISE NOTICE 'ok  % (%)', label, SQLERRM;
END $$;

CREATE FUNCTION pg_temp.queued() RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$ SELECT count(*) FROM pgmq.q_inbound_emails $$;
CREATE FUNCTION pg_temp.status(p_key text) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
  SELECT status FROM public.inbound_emails WHERE dedupe_key = p_key
$$;
CREATE FUNCTION pg_temp.reason(p_key text) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
  SELECT reason_code FROM public.inbound_emails WHERE dedupe_key = p_key
$$;
CREATE FUNCTION pg_temp.email_id(p_key text) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$
  SELECT id FROM public.inbound_emails WHERE dedupe_key = p_key
$$;
CREATE FUNCTION pg_temp.ingest(p_alias text, p_key text, p_event jsonb) RETURNS text LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE v_id uuid;
BEGIN
  SELECT r.email_id INTO v_id FROM public.ingestion_receive(p_alias, p_key, 'no-reply@demo-bank.test', 's', now(), 'raw/' || p_key) r;
  -- Drain this message so queue counts below only see requeued emails.
  PERFORM pgmq.purge_queue('inbound_emails');
  RETURN public.ingest_bank_transaction(v_id, jsonb_build_object('status', 'parsed', 'confidence', 0.95, 'parserVersion', 'core-test',
    'bankId', 'demo', 'templateId', 't', 'trace', '[]'::jsonb, 'event', p_event));
END $$;
CREATE FUNCTION pg_temp.purchase(p_last4 text, p_amount text, p_currency text DEFAULT 'DOP') RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('eventType', 'purchase', 'amount', p_amount, 'currency', p_currency, 'occurredOn', '2026-11-28',
                            'accountLast4', p_last4, 'merchant', 'Tienda Demo')
$$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000a7', 'a7@test.local'),
  ('00000000-0000-0000-0000-0000000000b7', 'b7@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, credit_limit, initial_balance, current_balance, last_4_digits) VALUES
  ('7a000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a7', 'Ahorro', 'savings', 'DOP', NULL, 10000, 10000, '1111'),
  ('7a000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a7', 'Otra', 'checking', 'DOP', NULL, 5000, 5000, '2222'),
  ('7a000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000a7', 'Dólares', 'savings', 'USD', NULL, 100, 100, '3333'),
  ('7a000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-0000000000b7', 'Ahorro B', 'savings', 'DOP', NULL, 1000, 1000, '9999');
INSERT INTO public.ingestion_addresses (user_id, alias) VALUES
  ('00000000-0000-0000-0000-0000000000a7', 'a7a7a7a7a7a7'),
  ('00000000-0000-0000-0000-0000000000b7', 'b7b7b7b7b7b7');

-- Three card purchases with the debit card's digits: none can be matched yet.
SET LOCAL ROLE service_role;
DO $$ BEGIN
  PERFORM pg_temp.eq(pg_temp.ingest('a7a7a7a7a7a7', 'p1', pg_temp.purchase('7777', '100.00')), 'needs_review', 'card digits unknown: review');
  PERFORM pg_temp.eq(pg_temp.ingest('a7a7a7a7a7a7', 'p2', pg_temp.purchase('7777', '200.00')), 'needs_review', 'second one too');
  PERFORM pg_temp.eq(pg_temp.ingest('a7a7a7a7a7a7', 'p3', pg_temp.purchase('7777', '5.00', 'USD')), 'needs_review', 'a USD one too');
  PERFORM pg_temp.eq(pg_temp.queued(), 0::bigint, 'queue empty');
END $$;
RESET ROLE;

-- The user confirms p1 on account ...1111: learns 7777. The other pending emails stay pending:
-- each one is confirmed on its own (owner's decision, 2026-12-01).
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a7","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM public.confirm_inbound_email(pg_temp.email_id('p1'),
    '{"type":"expense","account_id":"7a000000-0000-0000-0000-000000000001","amount":100,"date":"2026-11-28","description":"Tienda Demo"}');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_digit_aliases WHERE account_id = '7a000000-0000-0000-0000-000000000001' AND last4 = '7777' AND source = 'learned'),
                     1::bigint, 'digits learned for the confirmed account');
  PERFORM pg_temp.eq(pg_temp.status('p2'), 'needs_review', 'the other DOP email stays pending');
  PERFORM pg_temp.eq(pg_temp.status('p3'), 'needs_review', 'the USD one too');
  PERFORM pg_temp.eq(pg_temp.queued(), 0::bigint, 'nothing requeued');
  PERFORM pg_temp.eq(pg_temp.reason('p1'), NULL::text, 'the confirmed email loses its review reason');
  -- The user confirms p2 too, on their own.
  PERFORM public.confirm_inbound_email(pg_temp.email_id('p2'),
    '{"type":"expense","account_id":"7a000000-0000-0000-0000-000000000001","amount":200,"date":"2026-11-28","description":"Tienda Demo"}');
  PERFORM pg_temp.eq(pg_temp.status('p2'), 'recorded', 'p2 recorded when the user confirms it');
END $$;
RESET ROLE;

-- Any NEW email with 7777 now lands on ...1111 by itself.
SET LOCAL ROLE service_role;
DO $$ BEGIN
  PERFORM pg_temp.eq(pg_temp.ingest('a7a7a7a7a7a7', 'p4', pg_temp.purchase('7777', '50.00')), 'recorded', 'new email with the card digits recorded');
  PERFORM pg_temp.eq((SELECT current_balance FROM public.accounts WHERE id = '7a000000-0000-0000-0000-000000000001'), 9650::numeric, 'on the right account (10000-100-200-50)');
  PERFORM pg_temp.eq(pg_temp.ingest('a7a7a7a7a7a7', 'p5', pg_temp.purchase('1111', '10.00')), 'recorded', 'the account number still works');
  -- Another user's card with the same digits is not affected.
  PERFORM pg_temp.eq(pg_temp.ingest('b7b7b7b7b7b7', 'q1', pg_temp.purchase('7777', '1.00')), 'needs_review', 'aliases are per user');
END $$;
RESET ROLE;

-- Ambiguity: digits another account already uses are never learned.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a7","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT pg_temp.fails($$SELECT public.add_account_digits('7a000000-0000-0000-0000-000000000002', '7777')$$, 'manual: 7777 already belongs to another DOP account');
SELECT pg_temp.fails($$SELECT public.add_account_digits('7a000000-0000-0000-0000-000000000002', '1111')$$, 'manual: another account number');
SELECT pg_temp.fails($$SELECT public.add_account_digits('7a000000-0000-0000-0000-000000000009', '4444')$$, 'manual: not my account');
SELECT pg_temp.fails($$SELECT public.add_account_digits('7a000000-0000-0000-0000-000000000002', '12a4')$$, 'manual: not four digits');
SELECT pg_temp.fails($$INSERT INTO public.account_digit_aliases (account_id, user_id, last4, source) VALUES ('7a000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a7', '5555', 'manual')$$,
                     'no direct inserts');
DO $$ BEGIN
  -- The same digits in another currency are a different card: allowed.
  PERFORM pg_temp.eq(public.add_account_digits('7a000000-0000-0000-0000-000000000003', '7777'), 1, 'manual USD alias: one pending email matches');
  PERFORM pg_temp.eq(pg_temp.status('p3'), 'needs_review', 'the USD email still waits for the user');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_digit_aliases), 2::bigint, 'user sees only their own aliases');
  DELETE FROM public.account_digit_aliases WHERE account_id = '7a000000-0000-0000-0000-000000000003';
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_digit_aliases), 1::bigint, 'user can remove an alias');
END $$;
RESET ROLE;

SELECT pg_temp.fails($$SELECT public.ingest_learn_digits('00000000-0000-0000-0000-0000000000a7', '7a000000-0000-0000-0000-000000000002', '8888', 'manual')$$,
                     'internal learner not callable by users') FROM (SELECT set_config('role', 'authenticated', true)) s;
RESET ROLE;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint, 'every balance matches its history');
END $$;

ROLLBACK;
