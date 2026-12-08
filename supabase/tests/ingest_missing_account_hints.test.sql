-- A bank email for an account YBank does not have active (migration 20261209000000). Run against a
-- LOCAL database only; rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

CREATE FUNCTION pg_temp.result(p_event jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('status', 'parsed', 'confidence', 0.95, 'parserVersion', 'core-test',
    'bankId', 'bhd', 'templateId', 'transfer-out', 'trace', '[]'::jsonb, 'event', p_event)
$$;

CREATE FUNCTION pg_temp.ingest(p_key text, p_event jsonb) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  SELECT r.email_id INTO v_id FROM public.ingestion_receive('cccccccccccc', p_key, 'alertas@bhd.com.do', 's', now(), 'raw/' || p_key) r;
  PERFORM public.ingest_bank_transaction(v_id, pg_temp.result(p_event));
  RETURN v_id;
END $$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000c3', 'missing@test.local'),
  ('00000000-0000-0000-0000-0000000000c4', 'other@test.local');
INSERT INTO public.accounts (id, user_id, institution_id, name, type, currency, initial_balance, current_balance, last_4_digits, is_active) VALUES
  ('c3000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c3', (SELECT id FROM public.institutions WHERE bank_code = 'bhd'),
   'BHD DOP', 'savings', 'DOP', 20000, 20000, '0025', false),
  ('c3000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c3', NULL, 'LAFISE', 'savings', 'DOP', 1000, 1000, '4444', true);
INSERT INTO public.ingestion_addresses (user_id, alias) VALUES ('00000000-0000-0000-0000-0000000000c3', 'cccccccccccc');

CREATE TEMP TABLE ids (k text PRIMARY KEY, id uuid);
GRANT SELECT, INSERT ON ids TO authenticated, service_role;

SET LOCAL ROLE service_role;
INSERT INTO ids SELECT 'archived', pg_temp.ingest('m1',
  '{"bankId":"bhd","eventType":"transfer_out","amount":"10000.00","currency":"DOP","occurredOn":"2026-12-08","accountLast4":"0025","counterpartyLast4":"4444","reference":"M10-1"}');
INSERT INTO ids SELECT 'unknown', pg_temp.ingest('m2',
  '{"bankId":"bhd","eventType":"transfer_out","amount":"500.00","currency":"DOP","occurredOn":"2026-12-08","accountLast4":"7777","counterpartyLast4":"4444","reference":"M10-2"}');
RESET ROLE;

-- H1. The archived account with those digits is offered.
SELECT pg_temp.eq((SELECT status || ' ' || reason_code FROM public.inbound_emails WHERE id = (SELECT id FROM ids WHERE k = 'archived')),
  'needs_review account_not_found_by_digits', 'H1 an archived account is not used on its own: the email waits');
SELECT pg_temp.eq((SELECT reason_params->>'archivedAccountId' FROM public.inbound_emails WHERE id = (SELECT id FROM ids WHERE k = 'archived')),
  'c3000000-0000-0000-0000-000000000001', 'H1 …offering to reactivate it');
-- H2. No account at all: what a new one needs.
SELECT pg_temp.eq((SELECT (reason_params ? 'archivedAccountId')::text || ' ' || (reason_params->>'bankId') || ' ' || (reason_params->>'last4')
                   FROM public.inbound_emails WHERE id = (SELECT id FROM ids WHERE k = 'unknown')),
  'false bhd 7777', 'H2 no archived account: the bank and digits for a new one');
SELECT pg_temp.eq((SELECT reason_params->>'bankName' IS NOT NULL FROM public.inbound_emails WHERE id = (SELECT id FROM ids WHERE k = 'unknown')),
  true, 'H2 with the bank''s name');

-- H3. Someone else cannot retry it.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c4","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM public.retry_inbound_email((SELECT id FROM ids WHERE k = 'archived'));
  RAISE EXCEPTION 'FAIL H3 another person retried the email';
EXCEPTION WHEN no_data_found THEN RAISE NOTICE 'ok  H3 another person cannot retry it';
END $$;
RESET ROLE;

-- H4. The person reactivates the account and retries: the email is read again and recorded.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT public.reactivate_account('c3000000-0000-0000-0000-000000000001') IS NULL;
SELECT pg_temp.eq(public.retry_inbound_email((SELECT id FROM ids WHERE k = 'archived')), true, 'H4 the person retries it');
RESET ROLE;
SELECT pg_temp.eq((SELECT status FROM public.inbound_emails WHERE id = (SELECT id FROM ids WHERE k = 'archived')), 'queued', 'H4 back in the queue');

-- The worker reads it again (same parse result).
SET LOCAL ROLE service_role;
SELECT public.ingest_bank_transaction((SELECT id FROM ids WHERE k = 'archived'), pg_temp.result(
  '{"bankId":"bhd","eventType":"transfer_out","amount":"10000.00","currency":"DOP","occurredOn":"2026-12-08","accountLast4":"0025","counterpartyLast4":"4444","reference":"M10-1"}')) IS NOT NULL;
RESET ROLE;
SELECT pg_temp.eq((SELECT status FROM public.inbound_emails WHERE id = (SELECT id FROM ids WHERE k = 'archived')), 'recorded', 'H4 now it is recorded');
SELECT pg_temp.eq((SELECT current_balance::numeric(12,2)::text FROM public.accounts WHERE id = 'c3000000-0000-0000-0000-000000000002'), '11000.00',
  'H4 the transfer reached LAFISE');

-- H5. A recorded email cannot be retried.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM public.retry_inbound_email((SELECT id FROM ids WHERE k = 'archived'));
  RAISE EXCEPTION 'FAIL H5 a recorded email was retried';
EXCEPTION WHEN check_violation THEN RAISE NOTICE 'ok  H5 a recorded email is not retried';
END $$;

ROLLBACK;
