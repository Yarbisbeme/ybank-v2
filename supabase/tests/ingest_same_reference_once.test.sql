-- A bank notice sent twice is recorded once (migration 20261208900000). Run against a LOCAL
-- database only; rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

CREATE FUNCTION pg_temp.ingest(p_key text, p_event jsonb) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  SELECT r.email_id INTO v_id FROM public.ingestion_receive('dddddddddddd', p_key, 'alertas@demo-bank.test', 's', now(), 'raw/' || p_key) r;
  RETURN public.ingest_bank_transaction(v_id, jsonb_build_object('status', 'parsed', 'confidence', 0.95, 'parserVersion', 'core-test',
    'bankId', 'demo', 'templateId', 'transfer-out', 'trace', '[]'::jsonb, 'event', p_event));
END $$;

CREATE FUNCTION pg_temp.bal(p uuid) RETURNS numeric LANGUAGE sql AS $$ SELECT current_balance FROM public.accounts WHERE id = p $$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000d1', 'dedupe@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance, last_4_digits) VALUES
  ('d1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000d1', 'BHD', 'savings', 'DOP', 20000, 20000, '0025'),
  ('d1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000d1', 'LAFISE', 'savings', 'DOP', 1000, 1000, '4444');
INSERT INTO public.ingestion_addresses (user_id, alias) VALUES ('00000000-0000-0000-0000-0000000000d1', 'dddddddddddd');

SET LOCAL ROLE service_role;

DO $$
DECLARE
  bhd uuid := 'd1000000-0000-0000-0000-000000000001';
  lafise uuid := 'd1000000-0000-0000-0000-000000000002';
  ev jsonb := '{"bankId":"demo","eventType":"transfer_out","amount":"10000.00","currency":"DOP","occurredOn":"2026-12-08","occurredAt":"16:05","accountLast4":"0025","counterpartyLast4":"4444","counterpartyName":"CLIENTE DEMO","reference":"M10-0000-1111-2222-3"}';
BEGIN
  PERFORM pg_temp.eq(pg_temp.ingest('first', ev), 'recorded', 'D1 the first notice is recorded');
  PERFORM pg_temp.eq(pg_temp.ingest('second', ev), 'recorded', 'D1 the same notice again is recorded too…');
  PERFORM pg_temp.eq((SELECT count(DISTINCT transaction_id) FROM public.inbound_emails WHERE dedupe_key IN ('first', 'second')), 1::bigint,
    'D1 …as the same movement');
  PERFORM pg_temp.eq((SELECT reason FROM public.inbound_emails WHERE dedupe_key = 'second'), 'paired_with_existing_movement', 'D1 the second says why');
  PERFORM pg_temp.eq(pg_temp.bal(bhd)::numeric(12,2)::text || ' ' || pg_temp.bal(lafise)::numeric(12,2)::text, '10000.00 11000.00', 'D1 the money moved once');

  -- Another transfer with its own reference is another movement.
  PERFORM pg_temp.ingest('third', jsonb_set(ev, '{reference}', '"M10-0000-3333-4444-5"'));
  PERFORM pg_temp.eq((SELECT count(DISTINCT transaction_id) FROM public.inbound_emails WHERE dedupe_key IN ('first', 'second', 'third')), 2::bigint,
    'D2 a different reference is a different movement');
  PERFORM pg_temp.eq(pg_temp.bal(bhd), 0::numeric, 'D2 and moves the money again');

  -- Same reference but another amount is not the same notice.
  PERFORM pg_temp.ingest('fourth', jsonb_set(jsonb_set(ev, '{amount}', '"50.00"'), '{counterpartyLast4}', '"4444"'));
  PERFORM pg_temp.eq((SELECT count(DISTINCT transaction_id) FROM public.inbound_emails WHERE dedupe_key IN ('first', 'second', 'third', 'fourth')), 3::bigint,
    'D3 the same reference with another amount is not taken for a repeat');
END $$;

ROLLBACK;
