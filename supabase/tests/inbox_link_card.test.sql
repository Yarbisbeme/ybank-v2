-- Buzón (owner 2026-12-27): a debit card purchase whose card YBank does not know is linked to one
-- of the person's accounts from the inbox (save_account_card + retry_inbound_email). That email,
-- read again, and the next ones from the same card are recorded on that account.
-- Run against a LOCAL database (npm run test:sql). Rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

-- The parsed purchase the worker hands to ingest_bank_transaction.
CREATE FUNCTION pg_temp.purchase(p_amount text, p_merchant text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('status', 'parsed', 'confidence', 0.95, 'parserVersion', 'core-test', 'bankId', 'demo',
    'templateId', 't', 'trace', '[]'::jsonb,
    'event', jsonb_build_object('eventType', 'purchase', 'amount', p_amount, 'currency', 'DOP', 'occurredOn', '2026-12-27',
                               'accountLast4', '4242', 'merchant', p_merchant))
$$;
CREATE FUNCTION pg_temp.email(p_key text) RETURNS public.inbound_emails LANGUAGE sql SECURITY DEFINER AS $$
  SELECT * FROM public.inbound_emails WHERE dedupe_key = p_key
$$;
CREATE FUNCTION pg_temp.account_of(p_key text) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$
  SELECT t.account_id FROM public.inbound_emails e JOIN public.transactions t ON t.id = e.transaction_id WHERE e.dedupe_key = p_key
$$;
CREATE FUNCTION pg_temp.balance(p_account uuid) RETURNS numeric LANGUAGE sql SECURITY DEFINER AS $$
  SELECT current_balance FROM public.accounts WHERE id = p_account
$$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000c1', 'c1@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance, last_4_digits) VALUES
  ('c1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1', 'Ahorro', 'savings', 'DOP', 10000, 10000, '9001'),
  ('c1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c1', 'Nómina', 'checking', 'DOP', 5000, 5000, '9002');
INSERT INTO public.ingestion_addresses (user_id, alias) VALUES ('00000000-0000-0000-0000-0000000000c1', 'c1c1c1c1c1c1');

-- L1: the card's digits match no account, so the purchase waits in the inbox, nothing recorded.
SET LOCAL ROLE service_role;
DO $$
DECLARE v_id uuid;
BEGIN
  SELECT r.email_id INTO v_id FROM public.ingestion_receive('c1c1c1c1c1c1', 'lc1', 'no-reply@demo-bank.test', 's', now(), 'raw/lc1') r;
  PERFORM pg_temp.eq(public.ingest_bank_transaction(v_id, pg_temp.purchase('350.00', 'Colmado Demo')), 'needs_review',
                     'L1 unknown card digits wait for review');
END $$;
RESET ROLE;
DO $$ BEGIN
  PERFORM pg_temp.eq((pg_temp.email('lc1')).reason_code, 'account_not_found_by_digits', 'L1 the inbox offers to create or link the account');
  PERFORM pg_temp.eq(pg_temp.balance('c1000000-0000-0000-0000-000000000002'), 5000::numeric, 'L1 no balance moved');
END $$;

-- L2: the person links the card to Nómina and the email goes back to the queue.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM pg_temp.eq(public.save_account_card('c1000000-0000-0000-0000-000000000002', '4242'), 1,
                     'L2 linking reports the waiting email with those digits');
  PERFORM pg_temp.eq(public.retry_inbound_email((pg_temp.email('lc1')).id), true, 'L2 the email is read again');
END $$;
RESET ROLE;
DO $$ BEGIN
  PERFORM pg_temp.eq((pg_temp.email('lc1')).status, 'queued', 'L2 back in the queue');
  PERFORM pg_temp.eq((SELECT is_current FROM public.account_digit_aliases
                      WHERE account_id = 'c1000000-0000-0000-0000-000000000002' AND last4 = '4242'), true,
                     'L2 the digits are Nómina''s debit card');
END $$;

-- L3: read again, it is recorded on Nómina; a later purchase with the same card goes there on its own.
SET LOCAL ROLE service_role;
DO $$
DECLARE v_id uuid;
BEGIN
  PERFORM public.ingest_bank_transaction((pg_temp.email('lc1')).id, pg_temp.purchase('350.00', 'Colmado Demo'));
  SELECT r.email_id INTO v_id FROM public.ingestion_receive('c1c1c1c1c1c1', 'lc2', 'no-reply@demo-bank.test', 's', now(), 'raw/lc2') r;
  PERFORM public.ingest_bank_transaction(v_id, pg_temp.purchase('120.00', 'Farmacia Demo'));
END $$;
RESET ROLE;
DO $$ BEGIN
  PERFORM pg_temp.eq((pg_temp.email('lc1')).status, 'recorded', 'L3 the linked email is recorded');
  PERFORM pg_temp.eq(pg_temp.account_of('lc1'), 'c1000000-0000-0000-0000-000000000002'::uuid, 'L3 on Nómina');
  PERFORM pg_temp.eq((pg_temp.email('lc2')).status, 'recorded', 'L3 the next purchase with the card is recorded on its own');
  PERFORM pg_temp.eq(pg_temp.account_of('lc2'), 'c1000000-0000-0000-0000-000000000002'::uuid, 'L3 also on Nómina');
  PERFORM pg_temp.eq(pg_temp.balance('c1000000-0000-0000-0000-000000000002'), 4530::numeric, 'L3 Nómina paid both');
  PERFORM pg_temp.eq(pg_temp.balance('c1000000-0000-0000-0000-000000000001'), 10000::numeric, 'L3 Ahorro untouched');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() c WHERE c.difference <> 0
                      AND c.account_id::text LIKE 'c1000000%'), 0::bigint, 'balances match their history');
END $$;

ROLLBACK;
