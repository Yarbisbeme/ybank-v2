-- Tests for I4d: an email that does not name the source account uses the user's only
-- checking/savings account at that bank. Run against a LOCAL database:
--   docker exec -i supabase_db_ybank-v2 psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/ingest_source_account_by_bank.test.sql
-- Rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

CREATE FUNCTION pg_temp.ingest(p_key text, p_event jsonb) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  SELECT r.email_id INTO v_id FROM public.ingestion_receive('d4d4d4d4d4d4', p_key, 'digital@notificaciones.lafise.com', 's', now(), 'raw/' || p_key) r;
  RETURN public.ingest_bank_transaction(v_id, jsonb_build_object('status', 'parsed', 'confidence', 0.95, 'parserVersion', 'core-test',
    'bankId', p_event->>'bankId', 'templateId', 'transfer-out', 'trace', '[]'::jsonb, 'event', p_event));
END $$;
CREATE FUNCTION pg_temp.reason(p_key text) RETURNS text LANGUAGE sql AS $$ SELECT reason FROM public.inbound_emails WHERE dedupe_key = p_key $$;
CREATE FUNCTION pg_temp.describe(p_key text) RETURNS text LANGUAGE sql AS $$
  SELECT a.name || '->' || coalesce(d.name, '-') || ' ' || t.amount || ' ' || coalesce(t.transfer_kind, '-')
  FROM public.inbound_emails e JOIN public.transactions t ON t.id = e.transaction_id
  JOIN public.accounts a ON a.id = t.account_id LEFT JOIN public.accounts d ON d.id = t.transfer_to_account_id
  WHERE e.dedupe_key = p_key
$$;
-- A LAFISE "Transferencia exitosa": amount and destination, no source account.
CREATE FUNCTION pg_temp.transfer(p_amount text, p_to text, p_currency text DEFAULT 'DOP') RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('bankId', 'lafise', 'templateId', 'transfer-out', 'eventType', 'transfer_out', 'amount', p_amount,
                            'currency', p_currency, 'occurredOn', '2026-11-30', 'counterpartyLast4', p_to)
$$;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.institutions WHERE bank_code IN ('apap', 'bhd', 'lafise', 'qik', 'scotiabank')), 5::bigint, 'the five adapter banks have their code');
END $$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000d4', 'd4@test.local');
INSERT INTO public.accounts (id, user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance, last_4_digits) VALUES
  ('d4000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000d4', (SELECT id FROM public.institutions WHERE bank_code = 'lafise'), 'Lafise', 'savings', 'DOP', NULL, 50000, 50000, NULL),
  ('d4000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000d4', (SELECT id FROM public.institutions WHERE bank_code = 'lafise'), 'Tarjeta Lafise', 'credit_card', 'DOP', 30000, -1000, -1000, '3775'),
  ('d4000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000d4', (SELECT id FROM public.institutions WHERE bank_code = 'qik'), 'Qik', 'savings', 'DOP', NULL, 0, 0, '2172'),
  ('d4000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000d4', (SELECT id FROM public.institutions WHERE bank_code = 'scotiabank'), 'Scotia', 'savings', 'DOP', NULL, 9000, 9000, '7485');
INSERT INTO public.ingestion_addresses (user_id, alias) VALUES ('00000000-0000-0000-0000-0000000000d4', 'd4d4d4d4d4d4');
SET LOCAL ROLE service_role;

DO $$ BEGIN
  -- Only one Lafise checking/savings account in DOP (the card does not count): it is the source.
  PERFORM pg_temp.eq(pg_temp.ingest('t1', pg_temp.transfer('1500.00', '2172')), 'recorded', 'source found by bank');
  PERFORM pg_temp.eq(pg_temp.describe('t1'), 'Lafise->Qik 1500.00 own_accounts', 'own transfer Lafise -> Qik, no tax');
  -- To a third party (destination not recognised): taxed transfer from the same account.
  PERFORM pg_temp.eq(pg_temp.ingest('t2', pg_temp.transfer('100.00', '0000')), 'recorded', 'third-party transfer recorded');
  PERFORM pg_temp.eq(pg_temp.describe('t2'), 'Lafise->- 100.20 third_party', 'third party pays DGII 0.2%');
  -- No Lafise account in USD: review, saying why.
  PERFORM pg_temp.eq(pg_temp.ingest('t3', pg_temp.transfer('10.00', '2172', 'USD')), 'needs_review', 'no USD account at that bank');
  PERFORM pg_temp.eq(pg_temp.reason('t3'), 'El correo no dice la cuenta y no tienes una sola cuenta USD en este banco', 'reason says why');
END $$;
RESET ROLE;

-- A second Lafise DOP account: ambiguous, never a guess.
INSERT INTO public.accounts (id, user_id, institution_id, name, type, currency, initial_balance, current_balance) VALUES
  ('d4000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000d4', (SELECT id FROM public.institutions WHERE bank_code = 'lafise'), 'Lafise 2', 'checking', 'DOP', 0, 0);
SET LOCAL ROLE service_role;
DO $$ BEGIN
  PERFORM pg_temp.eq(pg_temp.ingest('t4', pg_temp.transfer('200.00', '2172')), 'needs_review', 'two accounts at that bank: review');
  -- Digits in the email still win over the bank fallback.
  PERFORM pg_temp.eq(pg_temp.ingest('t5', pg_temp.transfer('300.00', '2172') || '{"accountLast4":"7485","bankId":"scotiabank"}'), 'recorded', 'with digits: matched by digits');
  PERFORM pg_temp.eq(pg_temp.describe('t5'), 'Scotia->Qik 300.00 own_accounts', 'the account named by its digits');
END $$;
RESET ROLE;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint, 'every balance matches its history');
END $$;

ROLLBACK;
