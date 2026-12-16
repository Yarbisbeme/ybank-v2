-- Tests for I4b: a transfer between own accounts exists once, whatever emails arrive and in
-- whatever order. Run against a LOCAL database:
--   docker exec -i supabase_db_ybank-v2 psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/ingest_pair_own_transfers.test.sql
-- Rolled back. Fictitious data. Bank S = sending bank (DOP ...1111), bank L = receiving (DOP ...2222).

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

CREATE FUNCTION pg_temp.balance(p uuid) RETURNS numeric LANGUAGE sql AS $$ SELECT current_balance FROM public.accounts WHERE id = p $$;
CREATE FUNCTION pg_temp.movements() RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM public.transactions WHERE user_id = '00000000-0000-0000-0000-0000000000f1'
$$;

CREATE FUNCTION pg_temp.ingest(p_key text, p_event jsonb) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  SELECT r.email_id INTO v_id FROM public.ingestion_receive('ffffffffffff', p_key, 'alertas@demo-bank.test', 's', now(), 'raw/' || p_key) r;
  RETURN public.ingest_bank_transaction(v_id, jsonb_build_object('status', 'parsed', 'confidence', 0.95, 'parserVersion', 'core-test',
    'bankId', 'demo', 'templateId', 't', 'trace', '[]'::jsonb, 'event', p_event));
END $$;

CREATE FUNCTION pg_temp.email(p_key text) RETURNS text LANGUAGE sql AS $$
  SELECT status || ' ' || coalesce(reason, '-') FROM public.inbound_emails WHERE dedupe_key = p_key
$$;
CREATE FUNCTION pg_temp.tx_of(p_key text) RETURNS uuid LANGUAGE sql AS $$
  SELECT transaction_id FROM public.inbound_emails WHERE dedupe_key = p_key
$$;
CREATE FUNCTION pg_temp.describe(p uuid) RETURNS text LANGUAGE sql AS $$
  SELECT t.type || ' ' || a.last_4_digits || '->' || coalesce(d.last_4_digits, '-') || ' ' || t.amount || ' ' || coalesce(t.transfer_kind, '-')
  FROM public.transactions t JOIN public.accounts a ON a.id = t.account_id LEFT JOIN public.accounts d ON d.id = t.transfer_to_account_id
  WHERE t.id = p
$$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000f1', 'f@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, credit_limit, initial_balance, current_balance, last_4_digits) VALUES
  ('5f000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000f1', 'Banco S', 'savings', 'DOP', NULL, 100000, 100000, '1111'),
  ('5f000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000f1', 'Banco L', 'savings', 'DOP', NULL, 0, 0, '2222');
INSERT INTO public.ingestion_addresses (user_id, alias) VALUES ('00000000-0000-0000-0000-0000000000f1', 'ffffffffffff');
CREATE TEMP TABLE base AS SELECT pg_temp.movements() AS n;
GRANT SELECT ON base TO PUBLIC;
SET LOCAL ROLE service_role;

-- 1. Sent, then received: one transfer.
DO $$ BEGIN
  PERFORM pg_temp.eq(pg_temp.ingest('a-out', '{"eventType":"transfer_out","amount":"5000.00","currency":"DOP","occurredOn":"2026-11-13","accountLast4":"1111","counterpartyLast4":"2222"}'), 'recorded', '1 sent: recorded');
  PERFORM pg_temp.eq(pg_temp.describe(pg_temp.tx_of('a-out')), 'transfer 1111->2222 5000.00 own_accounts', '1 own transfer, no tax');
  PERFORM pg_temp.eq(pg_temp.ingest('a-in', '{"eventType":"transfer_in","amount":"5000.00","currency":"DOP","occurredOn":"2026-11-13","accountLast4":"2222"}'), 'recorded', '1 received: recorded');
  PERFORM pg_temp.eq(pg_temp.tx_of('a-in'), pg_temp.tx_of('a-out'), '1 received email paired with the same transfer');
  PERFORM pg_temp.eq(pg_temp.email('a-in'), 'recorded paired_with_existing_movement', '1 reason says it was paired');
  PERFORM pg_temp.eq(pg_temp.movements() - (SELECT n FROM base), 1::bigint, '1 one movement in total');
  PERFORM pg_temp.eq(pg_temp.balance('5f000000-0000-0000-0000-000000000002'), 5000::numeric, '1 destination credited once');
END $$;

-- 2. Received first, then sent: the income becomes the transfer.
DO $$ BEGIN
  PERFORM pg_temp.eq(pg_temp.ingest('b-in', '{"eventType":"transfer_in","amount":"700.00","currency":"DOP","occurredOn":"2026-11-14","accountLast4":"2222"}'), 'recorded', '2 received first: recorded as income');
  PERFORM pg_temp.eq(pg_temp.describe(pg_temp.tx_of('b-in')), 'income 2222->- 700.00 -', '2 it is an income for now');
  PERFORM pg_temp.eq(pg_temp.balance('5f000000-0000-0000-0000-000000000002'), 5700::numeric, '2 destination credited');
  PERFORM pg_temp.eq(pg_temp.ingest('b-out', '{"eventType":"transfer_out","amount":"700.00","currency":"DOP","occurredOn":"2026-11-15","accountLast4":"1111","counterpartyLast4":"2222"}'), 'recorded', '2 sent later: recorded');
  PERFORM pg_temp.eq(pg_temp.tx_of('b-out'), pg_temp.tx_of('b-in'), '2 same movement, converted');
  PERFORM pg_temp.eq(pg_temp.describe(pg_temp.tx_of('b-out')), 'transfer 1111->2222 700.00 own_accounts', '2 now an own transfer');
  PERFORM pg_temp.eq(pg_temp.email('b-out'), 'recorded paired_with_existing_movement', '2 reason says it was paired');
  PERFORM pg_temp.eq(pg_temp.balance('5f000000-0000-0000-0000-000000000002'), 5700::numeric, '2 destination not credited twice');
  PERFORM pg_temp.eq(pg_temp.balance('5f000000-0000-0000-0000-000000000001'), 94300::numeric, '2 source debited once (100000 - 5000 - 700)');
  PERFORM pg_temp.eq(pg_temp.movements() - (SELECT n FROM base), 2::bigint, '2 still two movements in total');
END $$;

-- 3. Only the sending bank notifies: the transfer is complete with one email.
DO $$ BEGIN
  PERFORM pg_temp.eq(pg_temp.ingest('c-out', '{"eventType":"transfer_out","amount":"300.00","currency":"DOP","occurredOn":"2026-11-16","accountLast4":"1111","counterpartyLast4":"2222"}'), 'recorded', '3 only sent: recorded');
  PERFORM pg_temp.eq(pg_temp.balance('5f000000-0000-0000-0000-000000000002'), 6000::numeric, '3 destination credited by the transfer itself');
END $$;

-- 4. Two real transfers of the same amount, each with its number: never merged.
DO $$ BEGIN
  PERFORM pg_temp.eq(pg_temp.ingest('d-out1', '{"eventType":"transfer_out","amount":"100.00","currency":"DOP","occurredOn":"2026-11-17","accountLast4":"1111","counterpartyLast4":"2222","reference":"d-out1"}'), 'recorded', '4 first sent');
  PERFORM pg_temp.eq(pg_temp.ingest('d-out2', '{"eventType":"transfer_out","amount":"100.00","currency":"DOP","occurredOn":"2026-11-17","accountLast4":"1111","counterpartyLast4":"2222","reference":"d-out2"}'), 'recorded', '4 second sent');
  PERFORM pg_temp.eq(pg_temp.tx_of('d-out1') <> pg_temp.tx_of('d-out2'), true, '4 two distinct transfers');
  PERFORM pg_temp.eq(pg_temp.ingest('d-in1', '{"eventType":"transfer_in","amount":"100.00","currency":"DOP","occurredOn":"2026-11-17","accountLast4":"2222","reference":"d-in1"}'), 'recorded', '4 first received');
  PERFORM pg_temp.eq(pg_temp.ingest('d-in2', '{"eventType":"transfer_in","amount":"100.00","currency":"DOP","occurredOn":"2026-11-17","accountLast4":"2222","reference":"d-in2"}'), 'recorded', '4 second received');
  PERFORM pg_temp.eq(pg_temp.tx_of('d-in1') <> pg_temp.tx_of('d-in2'), true, '4 each received email pairs with a different transfer');
  PERFORM pg_temp.eq(pg_temp.balance('5f000000-0000-0000-0000-000000000002'), 6200::numeric, '4 destination +200, not +400');
  -- A third "received" of the same amount has nothing left to pair with: it is an income.
  PERFORM pg_temp.eq(pg_temp.ingest('d-in3', '{"eventType":"transfer_in","amount":"100.00","currency":"DOP","occurredOn":"2026-11-17","accountLast4":"2222","reference":"d-in3"}'), 'recorded', '4 third received');
  PERFORM pg_temp.eq(pg_temp.describe(pg_temp.tx_of('d-in3')), 'income 2222->- 100.00 -', '4 an unmatched received email is an income');
END $$;

-- 5. Different amount, or too far apart: not paired.
DO $$ BEGIN
  PERFORM pg_temp.eq(pg_temp.ingest('e-out', '{"eventType":"transfer_out","amount":"900.00","currency":"DOP","occurredOn":"2026-11-01","accountLast4":"1111","counterpartyLast4":"2222"}'), 'recorded', '5 sent');
  PERFORM pg_temp.eq(pg_temp.ingest('e-in-late', '{"eventType":"transfer_in","amount":"900.00","currency":"DOP","occurredOn":"2026-11-10","accountLast4":"2222"}'), 'recorded', '5 received 9 days later');
  PERFORM pg_temp.eq(pg_temp.tx_of('e-in-late') <> pg_temp.tx_of('e-out'), true, '5 more than 3 days apart: not paired');
  PERFORM pg_temp.eq(pg_temp.ingest('e-in-amount', '{"eventType":"transfer_in","amount":"899.00","currency":"DOP","occurredOn":"2026-11-01","accountLast4":"2222"}'), 'recorded', '5 received with another amount');
  PERFORM pg_temp.eq(pg_temp.tx_of('e-in-amount') <> pg_temp.tx_of('e-out'), true, '5 different amount: not paired');
END $$;
RESET ROLE;

-- 6. Entered by hand first: the email pairs with it.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
CREATE TEMP TABLE manual AS SELECT public.save_transaction('{"type":"transfer","account_id":"5f000000-0000-0000-0000-000000000001","transfer_to_account_id":"5f000000-0000-0000-0000-000000000002","amount":1234,"date":"2026-11-20"}') AS id;
GRANT SELECT ON manual TO PUBLIC;
RESET ROLE;
SET LOCAL ROLE service_role;
DO $$ BEGIN
  PERFORM pg_temp.eq(pg_temp.ingest('f-out', '{"eventType":"transfer_out","amount":"1234.00","currency":"DOP","occurredOn":"2026-11-20","accountLast4":"1111","counterpartyLast4":"2222"}'), 'recorded', '6 sent email after manual entry');
  PERFORM pg_temp.eq(pg_temp.tx_of('f-out'), (SELECT id FROM manual), '6 paired with the manual transfer');
  PERFORM pg_temp.eq(pg_temp.ingest('f-in', '{"eventType":"transfer_in","amount":"1234.00","currency":"DOP","occurredOn":"2026-11-21","accountLast4":"2222"}'), 'recorded', '6 received email too');
  PERFORM pg_temp.eq(pg_temp.tx_of('f-in'), (SELECT id FROM manual), '6 both emails on the one manual transfer');
END $$;
RESET ROLE;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint, 'every balance matches its history');
END $$;

ROLLBACK;
