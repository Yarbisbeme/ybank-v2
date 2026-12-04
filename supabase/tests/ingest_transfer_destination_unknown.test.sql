-- Transfers whose email does not say where the money went (doc 06 §5.9). Scenarios E1-E6 there.
-- Scotiabank "Transferencias a terceros" (ACH to another bank, the user's own included) and the
-- receiving bank's email hours or days later. Run against a LOCAL database (npm run test:sql).
-- Rolled back. Fictitious user, accounts and amounts.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;
CREATE FUNCTION pg_temp.email(p_key text) RETURNS public.inbound_emails LANGUAGE sql SECURITY DEFINER AS $$
  SELECT * FROM public.inbound_emails WHERE dedupe_key = p_key
$$;
CREATE FUNCTION pg_temp.bal(p_account uuid) RETURNS numeric LANGUAGE sql SECURITY DEFINER AS $$
  SELECT current_balance FROM public.accounts WHERE id = p_account
$$;
CREATE FUNCTION pg_temp.movements() RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$
  SELECT count(*) FROM public.transactions WHERE user_id = '00000000-0000-0000-0000-0000000000a5' AND NOT is_balance_adjustment
$$;
CREATE FUNCTION pg_temp.has_tax(p_tx uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$
  SELECT EXISTS (SELECT 1 FROM public.transaction_items i WHERE i.transaction_id = p_tx AND (i.tax_rule_id IS NOT NULL OR i.name LIKE 'Comisión DGII%'))
$$;
-- Scotiabank: only the amount and the source account.
CREATE FUNCTION pg_temp.sent(p_key text, p_amount text, p_on text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  SELECT r.email_id INTO v_id FROM public.ingestion_receive('a5a5a5a5a5a5', p_key, 'alertas@scotiabank.com', 's', now(), 'raw/' || p_key) r;
  RETURN public.ingest_bank_transaction(v_id, jsonb_build_object('status', 'parsed', 'confidence', 0.95, 'parserVersion', 't',
    'bankId', 'scotiabank', 'templateId', 'third-party-transfer', 'trace', '[]'::jsonb,
    'event', jsonb_build_object('bankId', 'scotiabank', 'templateId', 'third-party-transfer', 'eventType', 'transfer_out',
      'amount', p_amount, 'currency', 'DOP', 'occurredOn', p_on, 'accountLast4', '7821')));
END $$;
-- LAFISE: money received in the account ending 4455.
CREATE FUNCTION pg_temp.received(p_key text, p_amount text, p_on text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  SELECT r.email_id INTO v_id FROM public.ingestion_receive('a5a5a5a5a5a5', p_key, 'digital@notificaciones.lafise.com', 's', now(), 'raw/' || p_key) r;
  RETURN public.ingest_bank_transaction(v_id, jsonb_build_object('status', 'parsed', 'confidence', 0.95, 'parserVersion', 't',
    'bankId', 'lafise', 'templateId', 'instant-transfer-in', 'trace', '[]'::jsonb,
    'event', jsonb_build_object('bankId', 'lafise', 'templateId', 'instant-transfer-in', 'eventType', 'transfer_in',
      'amount', p_amount, 'currency', 'DOP', 'occurredOn', p_on, 'accountLast4', '4455')));
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.eq(anyelement, anyelement, text), pg_temp.email(text), pg_temp.bal(uuid),
  pg_temp.movements(), pg_temp.has_tax(uuid) TO authenticated;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000a5', 'a5@test.local');
INSERT INTO public.accounts (id, user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance, last_4_digits) VALUES
  ('a5000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a5', (SELECT id FROM public.institutions WHERE bank_code = 'scotiabank'), 'Scotia', 'savings', 'DOP', NULL, 50000, 50000, '7821'),
  ('a5000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a5', (SELECT id FROM public.institutions WHERE bank_code = 'lafise'), 'Lafise', 'savings', 'DOP', NULL, 1000, 1000, '4455');
INSERT INTO public.ingestion_addresses (user_id, alias) VALUES ('00000000-0000-0000-0000-0000000000a5', 'a5a5a5a5a5a5');

-- E1. The outgoing email names no destination: it waits, nothing moves, no tax.
-- E2. The money arrives at LAFISE (ACH, two days later): no second movement, a suggestion.
SET LOCAL ROLE service_role;
DO $$ BEGIN
  PERFORM pg_temp.eq(pg_temp.sent('e1', '2000.00', '2026-12-04'), 'needs_review', 'E1 no destination: waits');
  PERFORM pg_temp.eq((pg_temp.email('e1')).reason_code, 'transfer_destination_unknown', 'E1 reason');
  PERFORM pg_temp.eq((pg_temp.email('e1')).reason_params->>'sourceAccountId', 'a5000000-0000-0000-0000-000000000001', 'E1 knows the source');
  PERFORM pg_temp.eq(pg_temp.bal('a5000000-0000-0000-0000-000000000001'), 50000::numeric, 'E1 Scotia untouched');
  PERFORM pg_temp.eq(pg_temp.movements(), 0::bigint, 'E1 nothing recorded');

  PERFORM pg_temp.eq(pg_temp.received('e2', '2000.00', '2026-12-07'), 'needs_review', 'E2 arrival: review, not income');
  PERFORM pg_temp.eq((pg_temp.email('e2')).reason_code, 'own_transfer_to_confirm', 'E2 reason');
  PERFORM pg_temp.eq((pg_temp.email('e2')).reason_params->>'outgoingEmailId', (pg_temp.email('e1')).id::text, 'E2 points at the waiting email');
  PERFORM pg_temp.eq((pg_temp.email('e2')).reason_params->>'sourceAccountName', 'Scotia', 'E2 names the source account');
  PERFORM pg_temp.eq(pg_temp.movements(), 0::bigint, 'E2 still nothing recorded');
END $$;
RESET ROLE;

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a5","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE v_tx uuid;
BEGIN
  -- E2. The user confirms: one transfer between their accounts, no tax, both emails resolved.
  v_tx := public.confirm_own_transfer((pg_temp.email('e2')).id);
  PERFORM pg_temp.eq(pg_temp.movements(), 1::bigint, 'E2 one movement');
  PERFORM pg_temp.eq((SELECT transfer_kind FROM public.transactions WHERE id = v_tx), 'own_accounts', 'E2 between own accounts');
  PERFORM pg_temp.eq(pg_temp.has_tax(v_tx), false, 'E2 no DGII tax');
  PERFORM pg_temp.eq(pg_temp.bal('a5000000-0000-0000-0000-000000000001'), 48000::numeric, 'E2 Scotia pays exactly the amount');
  PERFORM pg_temp.eq(pg_temp.bal('a5000000-0000-0000-0000-000000000002'), 3000::numeric, 'E2 LAFISE receives it');
  PERFORM pg_temp.eq((pg_temp.email('e1')).transaction_id, v_tx, 'E2 outgoing email linked');
  PERFORM pg_temp.eq((pg_temp.email('e2')).transaction_id, v_tx, 'E2 incoming email linked');
  PERFORM pg_temp.eq((SELECT origin FROM public.transactions WHERE id = v_tx), 'email_reviewed', 'E2 confirmed by the user');
  BEGIN
    PERFORM public.confirm_own_transfer((pg_temp.email('e2')).id);
    RAISE EXCEPTION 'FAIL E2 confirmed twice';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'ok  E2 cannot be confirmed twice';
  END;
END $$;
RESET ROLE;

-- E3. Today's case: the outgoing transfer was already recorded as a third party with tax.
--     (Recorded as the pipeline did before this change: a typed third-party transfer.)
SET LOCAL ROLE authenticated;
DO $$
DECLARE v_tx uuid;
BEGIN
  v_tx := public.save_transaction('{"type":"transfer","account_id":"a5000000-0000-0000-0000-000000000001","amount":5000,"date":"2026-12-10","description":"Transferencia enviada"}');
  PERFORM pg_temp.eq(pg_temp.has_tax(v_tx), true, 'E3 third party pays the DGII tax');
  PERFORM pg_temp.eq(pg_temp.bal('a5000000-0000-0000-0000-000000000001') < 43000, true, 'E3 Scotia paid amount plus tax');
END $$;
RESET ROLE;
SET LOCAL ROLE service_role;
DO $$ BEGIN
  PERFORM pg_temp.eq(pg_temp.received('e3', '5000.00', '2026-12-10'), 'needs_review', 'E3 arrival the same afternoon: review');
  PERFORM pg_temp.eq((pg_temp.email('e3')).reason_code, 'own_transfer_to_confirm', 'E3 reason');
  PERFORM pg_temp.eq(pg_temp.movements(), 2::bigint, 'E3 no income added');
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_tx uuid;
  v_suggested uuid := ((pg_temp.email('e3')).reason_params->>'transactionId')::uuid;
BEGIN
  v_tx := public.confirm_own_transfer((pg_temp.email('e3')).id);
  PERFORM pg_temp.eq(v_tx, v_suggested, 'E3 the same movement, converted');
  PERFORM pg_temp.eq(pg_temp.movements(), 2::bigint, 'E3 still two movements');
  PERFORM pg_temp.eq(pg_temp.has_tax(v_tx), false, 'E3 the tax is gone');
  PERFORM pg_temp.eq(pg_temp.bal('a5000000-0000-0000-0000-000000000001'), 43000::numeric, 'E3 Scotia gets the tax back');
  PERFORM pg_temp.eq(pg_temp.bal('a5000000-0000-0000-0000-000000000002'), 8000::numeric, 'E3 LAFISE receives it');
END $$;

-- E4. The user edits the third-party transfer by hand into a transfer to LAFISE: no tax; the
--     LAFISE email arriving five days later (past a weekend) asks whether it is that transfer
--     (more than a day apart: ingest_pairing_window W1), and confirming adds no movement.
DO $$
DECLARE v_tx uuid;
BEGIN
  v_tx := public.save_transaction('{"type":"transfer","account_id":"a5000000-0000-0000-0000-000000000001","amount":700,"date":"2026-12-11","description":"Transferencia enviada"}');
  PERFORM pg_temp.eq(pg_temp.has_tax(v_tx), true, 'E4 recorded as third party first');
  PERFORM public.save_transaction(jsonb_build_object('id', v_tx, 'type', 'transfer', 'account_id', 'a5000000-0000-0000-0000-000000000001',
    'transfer_to_account_id', 'a5000000-0000-0000-0000-000000000002', 'amount', 700, 'date', '2026-12-11'));
  PERFORM pg_temp.eq(pg_temp.has_tax(v_tx), false, 'E4 edited to own account: no tax');
  PERFORM pg_temp.eq(pg_temp.bal('a5000000-0000-0000-0000-000000000001'), 42300::numeric, 'E4 Scotia pays exactly the amount');
END $$;
RESET ROLE;
SET LOCAL ROLE service_role;
DO $$ BEGIN
  PERFORM pg_temp.eq(pg_temp.received('e4', '700.00', '2026-12-16'), 'needs_review', 'E4 arrival five days later: asks');
  PERFORM pg_temp.eq((pg_temp.email('e4')).reason_code, 'own_transfer_to_confirm', 'E4 suggests that transfer');
  PERFORM pg_temp.eq((pg_temp.email('e4')).reason_params->>'linked', 'true', 'E4 the transfer already reaches LAFISE');
  PERFORM pg_temp.eq(pg_temp.movements(), 3::bigint, 'E4 no second movement');
  PERFORM pg_temp.eq(pg_temp.bal('a5000000-0000-0000-0000-000000000002'), 8700::numeric, 'E4 LAFISE counted once');

  -- E6. A different amount, or an arrival more than 7 days later, is an ordinary income.
  PERFORM pg_temp.eq(pg_temp.sent('e6a', '300.00', '2026-12-01'), 'needs_review', 'E6 another transfer waits');
  PERFORM pg_temp.eq(pg_temp.received('e6b', '301.00', '2026-12-02'), 'recorded', 'E6 a different amount is income');
  PERFORM pg_temp.eq(pg_temp.received('e6c', '300.00', '2026-12-20'), 'recorded', 'E6 too late is income');
END $$;
RESET ROLE;

-- E5. A real third party: the user answers "a un tercero" in the inbox; the tax applies.
-- (The pipeline clears the session it borrowed: sign the user in again.)
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a5","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE v_tx uuid; v_n bigint := pg_temp.movements(); v_lafise numeric := pg_temp.bal('a5000000-0000-0000-0000-000000000002');
BEGIN
  -- E4 (answer). "Sí, es mi transferencia": linked, no new movement, LAFISE counted once.
  PERFORM public.confirm_own_transfer((pg_temp.email('e4')).id);
  PERFORM pg_temp.eq((pg_temp.email('e4')).status, 'recorded', 'E4 confirmed');
  PERFORM pg_temp.eq(pg_temp.movements(), v_n, 'E4 confirming adds no movement');
  PERFORM pg_temp.eq(pg_temp.bal('a5000000-0000-0000-0000-000000000002'), v_lafise, 'E4 confirming does not move LAFISE');

  v_tx := public.confirm_inbound_email((pg_temp.email('e6a')).id,
    '{"type":"transfer","account_id":"a5000000-0000-0000-0000-000000000001","amount":300,"date":"2026-12-01"}');
  PERFORM pg_temp.eq((SELECT transfer_kind FROM public.transactions WHERE id = v_tx), 'third_party', 'E5 confirmed as third party');
  PERFORM pg_temp.eq(pg_temp.has_tax(v_tx), true, 'E5 with the DGII tax');
END $$;
RESET ROLE;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint, 'every balance matches its history');
END $$;

ROLLBACK;
