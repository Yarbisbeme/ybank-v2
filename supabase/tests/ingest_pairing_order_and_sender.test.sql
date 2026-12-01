-- Pairing must not merge two different movements (owner's case, 2026-12-01). Scenarios P1-P4.
-- A Toke of 2,000 from another person (income, day D-1), then the owner's own 2,000 LAFISE -> Qik
-- (day D): two movements, never one. Run against a LOCAL database (npm run test:sql). Rolled back.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;
CREATE FUNCTION pg_temp.ingest(p_key text, p_from text, p_bank text, p_event jsonb) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  SELECT r.email_id INTO v_id FROM public.ingestion_receive('a6a6a6a6a6a6', p_key, p_from, 's', now(), 'raw/' || p_key) r;
  RETURN public.ingest_bank_transaction(v_id, jsonb_build_object('status', 'parsed', 'confidence', 0.95, 'parserVersion', 't',
    'bankId', p_bank, 'templateId', 't', 'trace', '[]'::jsonb, 'event', p_event || jsonb_build_object('bankId', p_bank, 'templateId', 't')));
END $$;
CREATE FUNCTION pg_temp.tx(p_key text) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$
  SELECT transaction_id FROM public.inbound_emails WHERE dedupe_key = p_key
$$;
CREATE FUNCTION pg_temp.kind(p_key text) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
  SELECT t.type::text FROM public.transactions t JOIN public.inbound_emails e ON e.transaction_id = t.id WHERE e.dedupe_key = p_key
$$;
CREATE FUNCTION pg_temp.bal(p_id uuid) RETURNS numeric LANGUAGE sql SECURITY DEFINER AS $$
  SELECT current_balance FROM public.accounts WHERE id = p_id
$$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000a6', 'a6@test.local');
INSERT INTO public.profiles (id, full_name) VALUES ('00000000-0000-0000-0000-0000000000a6', 'Cliente Demo Prueba')
ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name;
INSERT INTO public.accounts (id, user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance, last_4_digits) VALUES
  ('a6000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a6', (SELECT id FROM public.institutions WHERE bank_code = 'lafise'), 'Lafise', 'savings', 'DOP', NULL, 10000, 10000, '9287'),
  ('a6000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a6', (SELECT id FROM public.institutions WHERE bank_code = 'qik'), 'Qik', 'savings', 'DOP', NULL, 1000, 1000, '7288');
INSERT INTO public.ingestion_addresses (user_id, alias) VALUES ('00000000-0000-0000-0000-0000000000a6', 'a6a6a6a6a6a6');

SET LOCAL ROLE service_role;
DO $$ BEGIN
  -- P1. The owner's case: a Toke from another person yesterday, the own transfer today.
  PERFORM pg_temp.eq(pg_temp.ingest('toke', 'no-reply-qik@qik.com.do', 'qik', '{"eventType":"transfer_in","amount":"2000.00","currency":"DOP","occurredOn":"2026-11-30","accountLast4":"7288","counterpartyName":"Persona Demo","merchant":"Toke"}'),
                     'recorded', 'P1 the Toke is an income');
  PERFORM pg_temp.eq(pg_temp.ingest('sent', 'digital@notificaciones.lafise.com', 'lafise', '{"eventType":"transfer_out","amount":"2000.00","currency":"DOP","occurredOn":"2026-12-01","counterpartyLast4":"7288","counterpartyName":"clien qik"}'),
                     'recorded', 'P1 the transfer is recorded');
  PERFORM pg_temp.eq(pg_temp.tx('sent') IS DISTINCT FROM pg_temp.tx('toke'), true, 'P1 two movements, not merged');
  PERFORM pg_temp.eq(pg_temp.kind('toke'), 'income', 'P1 the Toke is still an income');
  PERFORM pg_temp.eq(pg_temp.kind('sent'), 'transfer', 'P1 the transfer is its own movement');
  PERFORM pg_temp.eq(pg_temp.bal('a6000000-0000-0000-0000-000000000002'), 5000::numeric, 'P1 Qik counts both (1000 + 2000 + 2000)');
  PERFORM pg_temp.eq(pg_temp.bal('a6000000-0000-0000-0000-000000000001'), 8000::numeric, 'P1 LAFISE pays once');

  -- P2. An income with no sender, three days before the transfer: too early to be it.
  PERFORM pg_temp.ingest('early', 'no-reply-qik@qik.com.do', 'qik', '{"eventType":"transfer_in","amount":"300.00","currency":"DOP","occurredOn":"2026-12-02","accountLast4":"7288"}');
  PERFORM pg_temp.ingest('late-sent', 'digital@notificaciones.lafise.com', 'lafise', '{"eventType":"transfer_out","amount":"300.00","currency":"DOP","occurredOn":"2026-12-05","counterpartyLast4":"7288","counterpartyName":"clien qik"}');
  PERFORM pg_temp.eq(pg_temp.tx('late-sent') IS DISTINCT FROM pg_temp.tx('early'), true, 'P2 three days earlier: not the same money');

  -- P3. Received the evening before, sent email after midnight, sender is the user: the same money.
  PERFORM pg_temp.ingest('in3', 'no-reply-qik@qik.com.do', 'qik', '{"eventType":"transfer_in","amount":"450.00","currency":"DOP","occurredOn":"2026-12-07","accountLast4":"7288","counterpartyName":"Cliente Demo"}');
  PERFORM pg_temp.ingest('out3', 'digital@notificaciones.lafise.com', 'lafise', '{"eventType":"transfer_out","amount":"450.00","currency":"DOP","occurredOn":"2026-12-08","counterpartyLast4":"7288","counterpartyName":"clien qik"}');
  PERFORM pg_temp.eq(pg_temp.tx('out3'), pg_temp.tx('in3'), 'P3 own sender, a day apart: paired');
  PERFORM pg_temp.eq(pg_temp.kind('out3'), 'transfer', 'P3 the income became the transfer');

  -- P4. Same day, same amount, but the received email names someone else: not paired.
  PERFORM pg_temp.ingest('in4', 'no-reply-qik@qik.com.do', 'qik', '{"eventType":"transfer_in","amount":"600.00","currency":"DOP","occurredOn":"2026-12-10","accountLast4":"7288","counterpartyName":"Otra Persona"}');
  PERFORM pg_temp.ingest('out4', 'digital@notificaciones.lafise.com', 'lafise', '{"eventType":"transfer_out","amount":"600.00","currency":"DOP","occurredOn":"2026-12-10","counterpartyLast4":"7288","counterpartyName":"clien qik"}');
  PERFORM pg_temp.eq(pg_temp.tx('out4') IS DISTINCT FROM pg_temp.tx('in4'), true, 'P4 another sender: never merged');
END $$;
RESET ROLE;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint, 'every balance matches its history');
END $$;

ROLLBACK;
