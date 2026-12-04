-- A received transfer joins an existing transfer on its own only when they are at most a day apart
-- (owner's case on staging, 2026-12-03). Scenarios W1-W7. Run against a LOCAL database
-- (npm run test:sql). Rolled back. Fictitious data.
--
-- LAFISE -> Qik on day D (recorded from LAFISE's email, no arrival email). On D+2 the owner sent
-- the same amount from Popular to Qik; Popular sent no email, and Qik's arrival email was joined to
-- the LAFISE transfer of D: the second transfer never reached Qik in YBank.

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
  SELECT count(*) FROM public.transactions WHERE user_id = '00000000-0000-0000-0000-0000000000a8' AND NOT is_balance_adjustment
$$;
-- LAFISE: money sent to the account ending 7288 (Qik).
CREATE FUNCTION pg_temp.sent(p_key text, p_amount text, p_on text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  SELECT r.email_id INTO v_id FROM public.ingestion_receive('a8a8a8a8a8a8', p_key, 'digital@notificaciones.lafise.com', 's', now(), 'raw/' || p_key) r;
  RETURN public.ingest_bank_transaction(v_id, jsonb_build_object('status', 'parsed', 'confidence', 0.95, 'parserVersion', 't',
    'bankId', 'lafise', 'templateId', 't', 'trace', '[]'::jsonb,
    'event', jsonb_build_object('bankId', 'lafise', 'templateId', 't', 'eventType', 'transfer_out', 'amount', p_amount,
      'currency', 'DOP', 'occurredOn', p_on, 'accountLast4', '9287', 'counterpartyLast4', '7288', 'counterpartyName', 'clien qik')));
END $$;
-- Qik: a Toke received from the user.
CREATE FUNCTION pg_temp.received(p_key text, p_amount text, p_on text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  SELECT r.email_id INTO v_id FROM public.ingestion_receive('a8a8a8a8a8a8', p_key, 'no-reply-qik@qik.com.do', 's', now(), 'raw/' || p_key) r;
  RETURN public.ingest_bank_transaction(v_id, jsonb_build_object('status', 'parsed', 'confidence', 0.95, 'parserVersion', 't',
    'bankId', 'qik', 'templateId', 'toke-received', 'trace', '[]'::jsonb,
    'event', jsonb_build_object('bankId', 'qik', 'templateId', 'toke-received', 'eventType', 'transfer_in', 'amount', p_amount,
      'currency', 'DOP', 'occurredOn', p_on, 'accountLast4', '7288', 'counterpartyName', 'Cliente Demo', 'merchant', 'Toke')));
END $$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000a8', 'a8@test.local');
INSERT INTO public.profiles (id, full_name) VALUES ('00000000-0000-0000-0000-0000000000a8', 'Cliente Demo Prueba')
ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name;
INSERT INTO public.accounts (id, user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance, last_4_digits) VALUES
  ('a8000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a8', (SELECT id FROM public.institutions WHERE bank_code = 'lafise'), 'Lafise', 'savings', 'DOP', NULL, 20000, 20000, '9287'),
  ('a8000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a8', (SELECT id FROM public.institutions WHERE bank_code = 'qik'), 'Qik', 'savings', 'DOP', NULL, 1000, 1000, '7288');
INSERT INTO public.ingestion_addresses (user_id, alias) VALUES ('00000000-0000-0000-0000-0000000000a8', 'a8a8a8a8a8a8');

SET LOCAL ROLE service_role;
DO $$ BEGIN
  -- W1. The owner's case: a transfer to Qik two days before the arrival is not joined on its own.
  PERFORM pg_temp.eq(pg_temp.sent('w1-sent', '2500.00', '2026-12-01'), 'recorded', 'W1 LAFISE -> Qik recorded');
  PERFORM pg_temp.eq(pg_temp.bal('a8000000-0000-0000-0000-000000000002'), 3500::numeric, 'W1 Qik has the first transfer');
  PERFORM pg_temp.eq(pg_temp.received('w1-in', '2500.00', '2026-12-03'), 'needs_review', 'W1 arrival two days later waits for the user');
  PERFORM pg_temp.eq((pg_temp.email('w1-in')).reason_code, 'own_transfer_to_confirm', 'W1 asks whether it is that transfer');
  PERFORM pg_temp.eq((pg_temp.email('w1-in')).reason_params->>'transactionId', (pg_temp.email('w1-sent')).transaction_id::text, 'W1 points at the transfer of day D');
  PERFORM pg_temp.eq((pg_temp.email('w1-in')).reason_params->>'linked', 'true', 'W1 the transfer already reaches Qik');
  PERFORM pg_temp.eq((pg_temp.email('w1-in')).reason_params->>'sourceAccountName', 'Lafise', 'W1 names the source account');
  PERFORM pg_temp.eq((pg_temp.email('w1-in')).reason_params->>'date', '2026-12-01', 'W1 says when it was sent');
  PERFORM pg_temp.eq(pg_temp.movements(), 1::bigint, 'W1 nothing recorded yet');
  PERFORM pg_temp.eq(pg_temp.bal('a8000000-0000-0000-0000-000000000002'), 3500::numeric, 'W1 Qik unchanged while it waits');

  -- W2. A transfer the day before the arrival is still joined on its own.
  PERFORM pg_temp.eq(pg_temp.sent('w2-sent', '500.00', '2026-12-09'), 'recorded', 'W2 transfer recorded');
  PERFORM pg_temp.eq(pg_temp.received('w2-in', '500.00', '2026-12-10'), 'recorded', 'W2 arrival the next day');
  PERFORM pg_temp.eq((pg_temp.email('w2-in')).reason_code, 'paired_with_existing_movement', 'W2 joined on its own');
  PERFORM pg_temp.eq((pg_temp.email('w2-in')).transaction_id, (pg_temp.email('w2-sent')).transaction_id, 'W2 same movement');

  -- W3. Same day: joined on its own too.
  PERFORM pg_temp.sent('w3-sent', '650.00', '2026-12-12');
  PERFORM pg_temp.eq(pg_temp.received('w3-in', '650.00', '2026-12-12'), 'recorded', 'W3 same day');
  PERFORM pg_temp.eq((pg_temp.email('w3-in')).transaction_id, (pg_temp.email('w3-sent')).transaction_id, 'W3 same movement');

  -- W4. More than seven days apart: an ordinary income, nothing to ask.
  PERFORM pg_temp.sent('w4-sent', '800.00', '2026-12-14');
  PERFORM pg_temp.eq(pg_temp.received('w4-in', '800.00', '2026-12-23'), 'recorded', 'W4 nine days later is income');
  PERFORM pg_temp.eq((pg_temp.email('w4-in')).transaction_id IS DISTINCT FROM (pg_temp.email('w4-sent')).transaction_id, true, 'W4 a movement of its own');

  -- W5 setup: another arrival three days after a transfer, answered "otro ingreso" below.
  PERFORM pg_temp.sent('w5-sent', '900.00', '2026-12-15');
  PERFORM pg_temp.eq(pg_temp.received('w5-in', '900.00', '2026-12-18'), 'needs_review', 'W5 three days later waits');

  -- W7 setup: an arrival whose suggested transfer changes before the user answers.
  PERFORM pg_temp.sent('w7-sent', '1200.00', '2026-12-20');
  PERFORM pg_temp.eq(pg_temp.received('w7-in', '1200.00', '2026-12-24'), 'needs_review', 'W7 four days later waits');
END $$;
RESET ROLE;

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a8","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_before bigint := pg_temp.movements();
  v_qik numeric := pg_temp.bal('a8000000-0000-0000-0000-000000000002');
  v_tx uuid;
BEGIN
  -- W6. "Sí, es mi transferencia": the email joins that transfer and no balance moves.
  v_tx := public.confirm_own_transfer((pg_temp.email('w1-in')).id);
  PERFORM pg_temp.eq(v_tx, (pg_temp.email('w1-sent')).transaction_id, 'W6 the same transfer');
  PERFORM pg_temp.eq((pg_temp.email('w1-in')).status, 'recorded', 'W6 email resolved');
  PERFORM pg_temp.eq((pg_temp.email('w1-in')).transaction_id, v_tx, 'W6 email linked to it');
  PERFORM pg_temp.eq(pg_temp.movements(), v_before, 'W6 no new movement');
  PERFORM pg_temp.eq(pg_temp.bal('a8000000-0000-0000-0000-000000000002'), v_qik, 'W6 Qik unchanged');

  -- W6b. Answering twice is refused.
  BEGIN
    PERFORM public.confirm_own_transfer((pg_temp.email('w1-in')).id);
    RAISE EXCEPTION 'FAIL W6b expected an error';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL %' THEN RAISE; END IF;
    PERFORM pg_temp.eq(SQLERRM, 'Este correo ya no espera esta confirmación', 'W6b already answered');
  END;

  -- W5. "No, es otro ingreso": an income of its own; the earlier transfer is untouched.
  v_tx := public.confirm_inbound_email((pg_temp.email('w5-in')).id,
    '{"type":"income","account_id":"a8000000-0000-0000-0000-000000000002","amount":900,"date":"2026-12-18","description":"Toke"}');
  PERFORM pg_temp.eq((SELECT type::text FROM public.transactions WHERE id = v_tx), 'income', 'W5 recorded as income');
  PERFORM pg_temp.eq(v_tx IS DISTINCT FROM (pg_temp.email('w5-sent')).transaction_id, true, 'W5 not the earlier transfer');
  PERFORM pg_temp.eq(pg_temp.bal('a8000000-0000-0000-0000-000000000002'), v_qik + 900, 'W5 Qik gets the 900');

  -- W7. The suggested transfer was edited (now another amount): confirming is refused.
  PERFORM public.save_transaction(jsonb_build_object('id', (pg_temp.email('w7-sent')).transaction_id, 'type', 'transfer',
    'account_id', 'a8000000-0000-0000-0000-000000000001', 'transfer_to_account_id', 'a8000000-0000-0000-0000-000000000002',
    'amount', 1100, 'date', '2026-12-20'));
  BEGIN
    PERFORM public.confirm_own_transfer((pg_temp.email('w7-in')).id);
    RAISE EXCEPTION 'FAIL W7 expected an error';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL %' THEN RAISE; END IF;
    PERFORM pg_temp.eq(SQLERRM, 'Esa transferencia cambió desde que llegó el correo: revísala a mano', 'W7 changed transfer refused');
  END;
  PERFORM pg_temp.eq((pg_temp.email('w7-in')).status, 'needs_review', 'W7 the email still waits');
END $$;
RESET ROLE;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint, 'every balance matches its history');
END $$;

ROLLBACK;
