-- Tests for §5.6 (doc 06): transfers to the user's own accounts recognised by the beneficiary
-- nickname ("<first name> <bank>"). Run against a LOCAL database:
--   docker exec -i supabase_db_ybank-v2 psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/ingest_own_account_nicknames.test.sql
-- Rolled back. Fictitious people ("Cliente Demo") and accounts.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

-- A LAFISE "Transferencia exitosa": no source digits (one LAFISE account), destination digits and nickname.
CREATE FUNCTION pg_temp.ingest(p_key text, p_amount text, p_to_last4 text, p_nickname text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  SELECT r.email_id INTO v_id FROM public.ingestion_receive('c0c0c0c0c0c0', p_key, 'digital@notificaciones.lafise.com', 's', now(), 'raw/' || p_key) r;
  RETURN public.ingest_bank_transaction(v_id, jsonb_build_object('status', 'parsed', 'confidence', 0.95, 'parserVersion', 't',
    'bankId', 'lafise', 'templateId', 'transfer-out', 'trace', '[]'::jsonb,
    'event', jsonb_build_object('bankId', 'lafise', 'templateId', 'transfer-out', 'eventType', 'transfer_out', 'amount', p_amount,
      'currency', 'DOP', 'occurredOn', '2026-12-01', 'counterpartyLast4', p_to_last4, 'counterpartyName', p_nickname)));
END $$;
CREATE FUNCTION pg_temp.email(p_key text) RETURNS public.inbound_emails LANGUAGE sql SECURITY DEFINER AS $$
  SELECT * FROM public.inbound_emails WHERE dedupe_key = p_key
$$;
CREATE FUNCTION pg_temp.dest(p_key text) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(d.name, '(terceros)') || ' ' || coalesce(t.transfer_kind, '-')
  FROM public.inbound_emails e JOIN public.transactions t ON t.id = e.transaction_id
  LEFT JOIN public.accounts d ON d.id = t.transfer_to_account_id WHERE e.dedupe_key = p_key
$$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000c0', 'c0@test.local');
INSERT INTO public.profiles (id, full_name) VALUES ('00000000-0000-0000-0000-0000000000c0', 'Cliente Demo Prueba')
ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name;
INSERT INTO public.accounts (id, user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance, last_4_digits) VALUES
  ('c0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c0', (SELECT id FROM public.institutions WHERE bank_code = 'lafise'), 'Lafise', 'savings', 'DOP', NULL, 50000, 50000, NULL),
  ('c0000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c0', (SELECT id FROM public.institutions WHERE bank_code = 'apap'), 'Ahorro APAP', 'savings', 'DOP', NULL, 0, 0, NULL),
  ('c0000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000c0', (SELECT id FROM public.institutions WHERE bank_code = 'qik'), 'Qik', 'savings', 'DOP', NULL, 0, 0, NULL),
  ('c0000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000c0', (SELECT id FROM public.institutions WHERE bank_code = 'qik'), 'Qik 2', 'checking', 'DOP', NULL, 0, 0, NULL);
INSERT INTO public.ingestion_addresses (user_id, alias) VALUES ('00000000-0000-0000-0000-0000000000c0', 'c0c0c0c0c0c0');

DO $$ BEGIN
  PERFORM pg_temp.eq(public.normalize_nickname('  CLIENTE  Ápap! '), 'cliente apap', 'nickname normalised');
  PERFORM pg_temp.eq(public.nickname_is_own('00000000-0000-0000-0000-0000000000c0', 'clien apap'), true, '"clien" starts the first name');
  PERFORM pg_temp.eq(public.nickname_is_own('00000000-0000-0000-0000-0000000000c0', 'Cliente Banco'), true, 'the whole first name');
  PERFORM pg_temp.eq(public.nickname_is_own('00000000-0000-0000-0000-0000000000c0', 'clientela apap'), false, 'a longer word is not the user');
  PERFORM pg_temp.eq(public.nickname_is_own('00000000-0000-0000-0000-0000000000c0', 'cli apap'), false, 'fewer than 4 letters is not enough');
  PERFORM pg_temp.eq(public.nickname_is_own('00000000-0000-0000-0000-0000000000c0', 'demo apap'), false, 'a surname alone is not the user');
  PERFORM pg_temp.eq(public.nickname_bank_account('00000000-0000-0000-0000-0000000000c0', 'clien apap', 'DOP')->>'accountId',
                     'c0000000-0000-0000-0000-000000000002', 'bank named -> its only account');
  PERFORM pg_temp.eq(public.nickname_bank_account('00000000-0000-0000-0000-0000000000c0', 'clien qik', 'DOP')->>'accountId',
                     NULL::text, 'two accounts at that bank -> no suggestion');
  PERFORM pg_temp.eq(public.nickname_bank_account('00000000-0000-0000-0000-0000000000c0', 'clien qik', 'DOP')->>'bankName',
                     'Qik Banco Digital', 'but the bank is still named');
  PERFORM pg_temp.eq(public.nickname_bank_account('00000000-0000-0000-0000-0000000000c0', 'clien', 'DOP'), NULL::jsonb, 'no bank named');
END $$;

SET LOCAL ROLE service_role;
DO $$
DECLARE e public.inbound_emails;
BEGIN
  -- 1. First time: the nickname looks like the user, nothing is recorded, review with a suggestion.
  PERFORM pg_temp.eq(pg_temp.ingest('n1', '1500.00', '7777', 'clien apap'), 'needs_review', '1 own-looking nickname: review');
  e := pg_temp.email('n1');
  PERFORM pg_temp.eq(e.reason_code, 'own_account_to_confirm', '1 code');
  PERFORM pg_temp.eq(e.reason_params->>'suggestedAccountId', 'c0000000-0000-0000-0000-000000000002', '1 suggests the APAP account');
  PERFORM pg_temp.eq(e.reason_params->>'nickname', 'clien apap', '1 keeps the nickname');
  PERFORM pg_temp.eq(e.transaction_id, NULL::uuid, '1 nothing recorded');
  PERFORM pg_temp.eq((SELECT current_balance FROM public.accounts WHERE id = 'c0000000-0000-0000-0000-000000000001'), 50000::numeric, '1 source untouched');

  -- 2. Someone else: third party with DGII, as before.
  PERFORM pg_temp.eq(pg_temp.ingest('n2', '100.00', '8888', 'Pedro Gomez'), 'recorded', '2 another person: recorded');
  PERFORM pg_temp.eq(pg_temp.dest('n2'), '(terceros) third_party', '2 to a third party');

  -- A second email with the same nickname, still pending.
  PERFORM pg_temp.eq(pg_temp.ingest('n3', '200.00', '7777', 'Clien  APAP'), 'needs_review', '3 same nickname: review too');
END $$;
RESET ROLE;

-- 4. The user confirms n1 on the APAP account: nickname and digits learned. n3 stays pending:
-- each email is confirmed on its own (owner's decision, 2026-12-01).
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c0","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM public.confirm_inbound_email((pg_temp.email('n1')).id,
    '{"type":"transfer","account_id":"c0000000-0000-0000-0000-000000000001","transfer_to_account_id":"c0000000-0000-0000-0000-000000000002","amount":1500,"date":"2026-12-01"}');
  PERFORM pg_temp.eq(pg_temp.dest('n1'), 'Ahorro APAP own_accounts', '4 recorded as own transfer, no tax');
  PERFORM pg_temp.eq((SELECT account_id FROM public.beneficiary_aliases WHERE nickname_key = 'clien apap'),
                     'c0000000-0000-0000-0000-000000000002'::uuid, '4 nickname learned');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_digit_aliases WHERE account_id = 'c0000000-0000-0000-0000-000000000002' AND last4 = '7777'),
                     1::bigint, '4 destination digits learned');
  PERFORM pg_temp.eq((pg_temp.email('n3')).status, 'needs_review', '4 the other email with that nickname stays pending');
  PERFORM pg_temp.eq((pg_temp.email('n1')).reason_code, NULL::text, '4 the confirmed email loses its review reason');
END $$;
RESET ROLE;

-- 5. Next time the nickname (different digits, other spelling) records on its own.
SET LOCAL ROLE service_role;
DO $$ BEGIN
  PERFORM pg_temp.eq(pg_temp.ingest('n4', '300.00', '6666', 'CLIEN APAP'), 'recorded', '5 learned nickname: recorded');
  PERFORM pg_temp.eq(pg_temp.dest('n4'), 'Ahorro APAP own_accounts', '5 own transfer to APAP, no tax');
  -- And the learned digits alone work too.
  PERFORM pg_temp.eq(pg_temp.ingest('n5', '50.00', '7777', 'otro apodo'), 'recorded', '5 learned digits: recorded');
  PERFORM pg_temp.eq(pg_temp.dest('n5'), 'Ahorro APAP own_accounts', '5 by digits');
END $$;
RESET ROLE;

-- Another user cannot see these nicknames.
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000c1', 'c1@test.local');
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.beneficiary_aliases), 0::bigint, 'nicknames are private');
END $$;
RESET ROLE;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint, 'every balance matches its history');
END $$;

ROLLBACK;
