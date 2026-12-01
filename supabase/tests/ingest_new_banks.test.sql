-- Banreservas and Banco Popular (doc 06 §4): their adapter codes let the pipeline pick the user's
-- account by bank when an email has no digits. Run against a LOCAL database (npm run test:sql).
-- Rolled back. Fictitious user and accounts.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

CREATE FUNCTION pg_temp.ingest(p_key text, p_from text, p_event jsonb) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  SELECT r.email_id INTO v_id FROM public.ingestion_receive('e1e1e1e1e1e1', p_key, p_from, 's', now(), 'raw/' || p_key) r;
  RETURN public.ingest_bank_transaction(v_id, jsonb_build_object('status', 'parsed', 'confidence', 0.95, 'parserVersion', 't',
    'bankId', p_event->>'bankId', 'templateId', p_event->>'templateId', 'trace', '[]'::jsonb, 'event', p_event));
END $$;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT bank_code FROM public.institutions WHERE name = 'Banreservas'), 'banreservas', 'Banreservas has its code');
  PERFORM pg_temp.eq((SELECT bank_code FROM public.institutions WHERE name = 'Banco Popular'), 'popular', 'Banco Popular has its code');
END $$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000e1', 'e1@test.local');
INSERT INTO public.accounts (id, user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance) VALUES
  ('e1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e1', (SELECT id FROM public.institutions WHERE bank_code = 'popular'), 'Popular', 'savings', 'DOP', NULL, 10000, 10000),
  ('e1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000e1', (SELECT id FROM public.institutions WHERE bank_code = 'banreservas'), 'Reservas', 'savings', 'DOP', NULL, 5000, 5000);
INSERT INTO public.ingestion_addresses (user_id, alias) VALUES ('00000000-0000-0000-0000-0000000000e1', 'e1e1e1e1e1e1');

SET LOCAL ROLE service_role;
DO $$ BEGIN
  -- Popular "Código Cash": no card, no digits. The user's only Popular DOP account pays it.
  PERFORM pg_temp.eq(pg_temp.ingest('cash', 'notificaciones@popularenlinea.com', jsonb_build_object('bankId', 'popular',
    'templateId', 'cash-code-withdrawal', 'eventType', 'cash_withdrawal', 'amount', '1000.00', 'currency', 'DOP',
    'occurredOn', '2026-12-01', 'merchant', 'Código Cash')), 'recorded', 'Código Cash recorded on the Popular account');
  PERFORM pg_temp.eq((SELECT current_balance FROM public.accounts WHERE id = 'e1000000-0000-0000-0000-000000000001'), 9000::numeric, 'Popular pays it');
  PERFORM pg_temp.eq((SELECT current_balance FROM public.accounts WHERE id = 'e1000000-0000-0000-0000-000000000002'), 5000::numeric, 'Banreservas untouched');
END $$;
RESET ROLE;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint, 'every balance matches its history');
END $$;

ROLLBACK;
