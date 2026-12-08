-- Tests for I4: new event types from the first bank adapters. Run against a LOCAL database:
--   docker exec -i supabase_db_ybank-v2 psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/ingest_bank_event_types.test.sql
-- Rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

CREATE FUNCTION pg_temp.balance(p uuid) RETURNS numeric LANGUAGE sql AS $$ SELECT current_balance FROM public.accounts WHERE id = p $$;

CREATE FUNCTION pg_temp.ingest(p_key text, p_event jsonb) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  SELECT r.email_id INTO v_id FROM public.ingestion_receive('eeeeeeeeeeee', p_key, 'alertas@demo-bank.test', 's', now(), 'raw/' || p_key) r;
  RETURN public.ingest_bank_transaction(v_id, jsonb_build_object('status', 'parsed', 'confidence', 0.95, 'parserVersion', 'core-test',
    'bankId', 'demo', 'templateId', 't', 'trace', '[]'::jsonb, 'event', p_event));
END $$;

CREATE FUNCTION pg_temp.reason(p_key text) RETURNS text LANGUAGE sql AS $$
  SELECT reason FROM public.inbound_emails WHERE dedupe_key = p_key
$$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000e1', 'e@test.local');
INSERT INTO public.profiles (id) VALUES ('00000000-0000-0000-0000-0000000000e1') ON CONFLICT (id) DO NOTHING;
-- The profile trigger creates the default cash account ("Efectivo", DOP); make it hold 1000.
UPDATE public.accounts SET initial_balance = 1000, current_balance = 1000
WHERE user_id = '00000000-0000-0000-0000-0000000000e1' AND type = 'cash';
INSERT INTO public.accounts (id, user_id, name, type, currency, credit_limit, initial_balance, current_balance, last_4_digits) VALUES
  ('4e000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e1', 'Ahorro', 'savings', 'DOP', NULL, 50000, 50000, '1111'),
  ('4e000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000e1', 'Visa US$', 'credit_card', 'USD', 500, -50, -50, '2222'),
  ('4e000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000e1', 'Cuenta US$', 'savings', 'USD', NULL, 300, 300, '3333');
INSERT INTO public.ingestion_addresses (user_id, alias) VALUES ('00000000-0000-0000-0000-0000000000e1', 'eeeeeeeeeeee');

DO $$
BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.accounts WHERE user_id = '00000000-0000-0000-0000-0000000000e1' AND type = 'cash'), 1::bigint, 'the user has one cash account');
END $$;

SET LOCAL ROLE service_role;

DO $$
DECLARE v_cash uuid := (SELECT id FROM public.accounts WHERE user_id = '00000000-0000-0000-0000-0000000000e1' AND type = 'cash');
BEGIN
  -- ATM withdrawal: bank -> cash, no DGII tax (own accounts).
  PERFORM pg_temp.eq(pg_temp.ingest('w1', '{"eventType":"cash_withdrawal","amount":"2000.00","currency":"DOP","occurredOn":"2026-11-28","accountLast4":"1111","merchant":"Cajero Demo"}'),
                     'recorded', 'ATM withdrawal recorded');
  PERFORM pg_temp.eq(pg_temp.balance('4e000000-0000-0000-0000-000000000001'), 48000::numeric, 'bank account pays exactly the amount (no tax)');
  PERFORM pg_temp.eq(pg_temp.balance(v_cash), 3000::numeric, 'cash account receives it');
  PERFORM pg_temp.eq((SELECT t.transfer_kind || ' ' || t.description FROM public.transactions t JOIN public.inbound_emails e ON e.transaction_id = t.id WHERE e.dedupe_key = 'w1'),
                     'own_accounts Retiro en cajero · Cajero Demo', 'classified as own transfer');

  -- USD withdrawal with no USD cash account: review.
  PERFORM pg_temp.eq(pg_temp.ingest('w2', '{"eventType":"cash_withdrawal","amount":"20.00","currency":"USD","occurredOn":"2026-11-28","accountLast4":"3333"}'),
                     'needs_review', 'no cash account in that currency: review');
  PERFORM pg_temp.eq(pg_temp.reason('w2') LIKE 'Retiro de cajero: no hay una única cuenta de efectivo en USD%', true, 'reason says why');

  -- Recurring service payment: expense by direct debit.
  PERFORM pg_temp.eq(pg_temp.ingest('b1', '{"eventType":"bill_payment","amount":"500.00","currency":"DOP","occurredOn":"2026-11-28","accountLast4":"1111","merchant":"Proveedor Demo · Servicio"}'),
                     'recorded', 'bill payment recorded');
  PERFORM pg_temp.eq((SELECT t.type || ' ' || t.payment_method || ' ' || t.description FROM public.transactions t JOIN public.inbound_emails e ON e.transaction_id = t.id WHERE e.dedupe_key = 'b1'),
                     'expense direct_debit Proveedor Demo · Servicio', 'expense by direct debit');
  PERFORM pg_temp.eq(pg_temp.balance('4e000000-0000-0000-0000-000000000001'), 47500::numeric, 'balance debited');

  -- US$ card paid from the peso account: review, with the real reason.
  PERFORM pg_temp.eq(pg_temp.ingest('c1', '{"eventType":"card_payment","amount":"5.00","currency":"USD","occurredOn":"2026-11-28","accountLast4":"2222","counterpartyLast4":"1111"}'),
                     'needs_review', 'cross-currency card payment: review');
  PERFORM pg_temp.eq(pg_temp.reason('c1') LIKE 'Pago de tarjeta entre monedas (USD desde una cuenta en DOP)%', true, 'reason names both currencies');
  PERFORM pg_temp.eq(pg_temp.balance('4e000000-0000-0000-0000-000000000002'), -50::numeric, 'card untouched');

  -- Same-currency card payment still works.
  PERFORM pg_temp.eq(pg_temp.ingest('c2', '{"eventType":"card_payment","amount":"5.00","currency":"USD","occurredOn":"2026-11-28","accountLast4":"2222","counterpartyLast4":"3333"}'),
                     'recorded', 'same-currency card payment recorded');
  PERFORM pg_temp.eq(pg_temp.balance('4e000000-0000-0000-0000-000000000002'), -45::numeric, 'card debt reduced');

  -- Informative (certificate interest): never on its own.
  PERFORM pg_temp.eq(pg_temp.ingest('i1', '{"eventType":"informative","amount":"16.22","currency":"DOP","occurredOn":"2026-10-31","accountLast4":"1111","taxCharged":"9.34"}'),
                     'needs_review', 'informative goes to review');

  -- Transfer with no source account in the email: review.
  PERFORM pg_temp.eq(pg_temp.ingest('t1', '{"eventType":"transfer_out","amount":"100.00","currency":"DOP","occurredOn":"2026-11-28","counterpartyLast4":"9999"}'),
                     'needs_review', 'transfer without source account: review');
  -- (No account at a bank with that code either: see ingest_source_account_by_bank.test.sql.)
  PERFORM pg_temp.eq(pg_temp.reason('t1'), 'El correo no dice la cuenta y no tienes una sola cuenta DOP en este banco', 'reason says the account is missing');
END $$;
RESET ROLE;

DO $$
BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint, 'every balance matches its history');
END $$;

ROLLBACK;
