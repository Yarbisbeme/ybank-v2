-- "¿A dónde fue?" suggests the usual own destination (doc 06 §5.9, scenarios S1-S5).
-- Run against a LOCAL database (npm run test:sql). Rolled back. Fictitious user, accounts, amounts.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;
CREATE FUNCTION pg_temp.email(p_key text) RETURNS public.inbound_emails LANGUAGE sql SECURITY DEFINER AS $$
  SELECT * FROM public.inbound_emails WHERE dedupe_key = p_key
$$;
-- Scotiabank "Transferencias a terceros": only the amount and the source account.
CREATE FUNCTION pg_temp.sent(p_key text, p_amount text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  SELECT r.email_id INTO v_id FROM public.ingestion_receive('b4b4b4b4b4b4', p_key, 'alertas@scotiabank.com', 's', now(), 'raw/' || p_key) r;
  RETURN public.ingest_bank_transaction(v_id, jsonb_build_object('status', 'parsed', 'confidence', 0.95, 'parserVersion', 't',
    'bankId', 'scotiabank', 'templateId', 'third-party-transfer', 'trace', '[]'::jsonb,
    'event', jsonb_build_object('bankId', 'scotiabank', 'templateId', 'third-party-transfer', 'eventType', 'transfer_out',
      'amount', p_amount, 'currency', 'DOP', 'occurredOn', public.today_rd(), 'accountLast4', '7821')));
END $$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000b4', 'b4@test.local');
INSERT INTO public.accounts (id, user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance, last_4_digits) VALUES
  ('b4000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000b4', (SELECT id FROM public.institutions WHERE bank_code = 'scotiabank'), 'Scotia', 'savings', 'DOP', NULL, 90000, 90000, '7821'),
  ('b4000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000b4', (SELECT id FROM public.institutions WHERE bank_code = 'lafise'), 'Lafise', 'savings', 'DOP', NULL, 0, 0, NULL),
  ('b4000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000b4', (SELECT id FROM public.institutions WHERE bank_code = 'apap'), 'APAP', 'savings', 'DOP', NULL, 0, 0, NULL),
  ('b4000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000b4', (SELECT id FROM public.institutions WHERE bank_code = 'scotiabank'), 'Visa Scotia', 'credit_card', 'DOP', 50000, -20000, -20000, NULL);
INSERT INTO public.ingestion_addresses (user_id, alias) VALUES ('00000000-0000-0000-0000-0000000000b4', 'b4b4b4b4b4b4');

-- S1. No history: the question comes without a suggestion.
SET LOCAL ROLE service_role;
DO $$ BEGIN
  PERFORM pg_temp.eq(pg_temp.sent('s1', '100.00'), 'needs_review', 'S1 waits for the user');
  PERFORM pg_temp.eq((pg_temp.email('s1')).reason_params ? 'suggestedAccountId', false, 'S1 no history, no suggestion');
END $$;
RESET ROLE;

-- History typed by the user: to LAFISE twice, to APAP once, and many payments to the Scotia card
-- (same bank: not what an "a terceros" email means). An old LAFISE->... not counted (180 days).
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b4","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE i int;
BEGIN
  PERFORM public.save_transaction(jsonb_build_object('type', 'transfer', 'account_id', 'b4000000-0000-0000-0000-000000000001',
    'transfer_to_account_id', 'b4000000-0000-0000-0000-000000000002', 'amount', 500, 'date', public.today_rd() - 20));
  PERFORM public.save_transaction(jsonb_build_object('type', 'transfer', 'account_id', 'b4000000-0000-0000-0000-000000000001',
    'transfer_to_account_id', 'b4000000-0000-0000-0000-000000000002', 'amount', 600, 'date', public.today_rd() - 10));
  PERFORM public.save_transaction(jsonb_build_object('type', 'transfer', 'account_id', 'b4000000-0000-0000-0000-000000000001',
    'transfer_to_account_id', 'b4000000-0000-0000-0000-000000000003', 'amount', 700, 'date', public.today_rd() - 5));
  FOR i IN 1..3 LOOP
    PERFORM public.save_transaction(jsonb_build_object('type', 'transfer', 'account_id', 'b4000000-0000-0000-0000-000000000001',
      'transfer_to_account_id', 'b4000000-0000-0000-0000-000000000004', 'amount', 100, 'date', public.today_rd() - i));
  END LOOP;
  -- Five old transfers to APAP, more than 180 days ago: they do not count.
  FOR i IN 1..5 LOOP
    PERFORM public.save_transaction(jsonb_build_object('type', 'transfer', 'account_id', 'b4000000-0000-0000-0000-000000000001',
      'transfer_to_account_id', 'b4000000-0000-0000-0000-000000000003', 'amount', 50, 'date', public.today_rd() - 200 - i));
  END LOOP;
  -- A third-party transfer has no destination: it does not count either.
  PERFORM public.save_transaction(jsonb_build_object('type', 'transfer', 'account_id', 'b4000000-0000-0000-0000-000000000001',
    'amount', 80, 'date', public.today_rd() - 2));
END $$;
RESET ROLE;

-- S2/S3. The usual destination is LAFISE: most frequent in 180 days, at another bank.
SET LOCAL ROLE service_role;
DO $$ BEGIN
  PERFORM pg_temp.eq(pg_temp.sent('s2', '5720.00'), 'needs_review', 'S2 still waits: a suggestion never records');
  PERFORM pg_temp.eq((pg_temp.email('s2')).reason_params->>'suggestedAccountId', 'b4000000-0000-0000-0000-000000000002', 'S2 suggests LAFISE');
  PERFORM pg_temp.eq((pg_temp.email('s2')).reason_params->>'suggestedAccountName', 'Lafise', 'S2 names it');
  PERFORM pg_temp.eq((pg_temp.email('s2')).transaction_id, NULL::uuid, 'S5 nothing recorded');
END $$;
RESET ROLE;

-- S4. An archived account is never suggested; the next usual one is.
UPDATE public.accounts SET is_active = false WHERE id = 'b4000000-0000-0000-0000-000000000002';
SET LOCAL ROLE service_role;
DO $$ BEGIN
  PERFORM pg_temp.sent('s4', '300.00');
  PERFORM pg_temp.eq((pg_temp.email('s4')).reason_params->>'suggestedAccountId', 'b4000000-0000-0000-0000-000000000003', 'S4 archived LAFISE skipped: APAP');
END $$;
RESET ROLE;

-- Users cannot call the helper (it takes a user id).
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN
    PERFORM public.usual_own_destination('00000000-0000-0000-0000-0000000000b4', 'b4000000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'FAIL usual_own_destination is callable by users';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  the helper is internal';
  END;
END $$;
RESET ROLE;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint, 'every balance matches its history');
END $$;

ROLLBACK;
