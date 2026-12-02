-- Origin of each movement (doc 06 §5.8): manual, email_auto, email_reviewed, adjustment.
-- Run against a LOCAL database (npm run test:sql). Rolled back. Fictitious user and accounts.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;
CREATE FUNCTION pg_temp.origin(p_id uuid) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
  SELECT origin FROM public.transactions WHERE id = p_id
$$;
CREATE FUNCTION pg_temp.email(p_key text) RETURNS public.inbound_emails LANGUAGE sql SECURITY DEFINER AS $$
  SELECT * FROM public.inbound_emails WHERE dedupe_key = p_key
$$;
CREATE FUNCTION pg_temp.ingest(p_key text, p_last4 text, p_amount text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  SELECT r.email_id INTO v_id FROM public.ingestion_receive('d1d1d1d1d1d1', p_key, 'no-reply@apap.com.do', 's', now(), 'raw/' || p_key) r;
  RETURN public.ingest_bank_transaction(v_id, jsonb_build_object('status', 'parsed', 'confidence', 0.95, 'parserVersion', 't',
    'bankId', 'apap', 'templateId', 'card-transaction', 'trace', '[]'::jsonb,
    'event', jsonb_build_object('bankId', 'apap', 'templateId', 'card-transaction', 'eventType', 'purchase', 'amount', p_amount,
      'currency', 'DOP', 'occurredOn', '2026-12-01', 'accountLast4', p_last4, 'merchant', 'Tienda Demo')));
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.eq(anyelement, anyelement, text), pg_temp.origin(uuid), pg_temp.email(text) TO authenticated;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000d1', 'd1@test.local');
INSERT INTO public.accounts (id, user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance, last_4_digits) VALUES
  ('d1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000d1', (SELECT id FROM public.institutions WHERE bank_code = 'apap'), 'APAP', 'savings', 'DOP', NULL, 10000, 10000, '1111');
INSERT INTO public.ingestion_addresses (user_id, alias) VALUES ('00000000-0000-0000-0000-0000000000d1', 'd1d1d1d1d1d1');

-- 1. Recorded by the pipeline on its own: email_auto.
SET LOCAL ROLE service_role;
DO $$ BEGIN
  PERFORM pg_temp.eq(pg_temp.ingest('o1', '1111', '100.00'), 'recorded', '1 known digits: recorded');
  PERFORM pg_temp.eq(pg_temp.origin((pg_temp.email('o1')).transaction_id), 'email_auto', '1 origin email_auto');
  -- 2. Unknown digits: waits for the user.
  PERFORM pg_temp.eq(pg_temp.ingest('o2', '9999', '50.00'), 'needs_review', '2 unknown digits: review');
  PERFORM pg_temp.eq(current_setting('ybank.origin', true), '', '1 the marker does not outlive the call');
END $$;
RESET ROLE;

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE v_id uuid;
BEGIN
  -- 2. The user confirms it in the inbox: email_reviewed.
  v_id := public.confirm_inbound_email((pg_temp.email('o2')).id,
    '{"type":"expense","account_id":"d1000000-0000-0000-0000-000000000001","amount":50,"date":"2026-12-01"}');
  PERFORM pg_temp.eq(pg_temp.origin(v_id), 'email_reviewed', '2 origin email_reviewed');

  -- 3. Typed in the app: manual. Editing an email movement keeps its origin.
  v_id := public.save_transaction('{"type":"expense","account_id":"d1000000-0000-0000-0000-000000000001","amount":25,"date":"2026-12-01"}');
  PERFORM pg_temp.eq(pg_temp.origin(v_id), 'manual', '3 origin manual');
  PERFORM public.save_transaction(jsonb_build_object('id', (pg_temp.email('o1')).transaction_id, 'type', 'expense',
    'account_id', 'd1000000-0000-0000-0000-000000000001', 'amount', 120, 'date', '2026-12-01'));
  PERFORM pg_temp.eq(pg_temp.origin((pg_temp.email('o1')).transaction_id), 'email_auto', '3 an edit keeps the origin');

  -- 4. A balance adjustment: adjustment.
  v_id := public.set_account_balance('d1000000-0000-0000-0000-000000000001', 20000);
  PERFORM pg_temp.eq(pg_temp.origin(v_id), 'adjustment', '4 origin adjustment');
END $$;

-- 5. A user cannot relabel a movement: origin is kept on every UPDATE.
DO $$
DECLARE v_id uuid;
BEGIN
  SELECT id INTO v_id FROM public.transactions WHERE user_id = '00000000-0000-0000-0000-0000000000d1' AND origin = 'manual' LIMIT 1;
  UPDATE public.transactions SET origin = 'email_auto' WHERE id = v_id;
  PERFORM pg_temp.eq(pg_temp.origin(v_id), 'manual', '5 a typed movement cannot be relabelled as from the bank');
END $$;
RESET ROLE;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint, 'every balance matches its history');
END $$;

ROLLBACK;
