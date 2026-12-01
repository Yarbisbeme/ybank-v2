-- A bank email forwarded by hand (doc 06 §5.7): the parser reads it but sends it to review
-- (reason forwarded_email). The pipeline must keep it pending with its event, never record it.
-- Run against a LOCAL database (npm run test:sql). Rolled back. Fictitious user and account.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000f1', 'f1@test.local');
INSERT INTO public.accounts (id, user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance, last_4_digits) VALUES
  ('f1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000f1', (SELECT id FROM public.institutions WHERE bank_code = 'banreservas'), 'Reservas', 'savings', 'DOP', NULL, 5000, 5000, '3305');
INSERT INTO public.ingestion_addresses (user_id, alias) VALUES ('00000000-0000-0000-0000-0000000000f1', 'f1f1f1f1f1f1');

SET LOCAL ROLE service_role;
DO $$
DECLARE v_id uuid; e public.inbound_emails;
BEGIN
  -- Sent by the user (their own address), with the bank's email inside.
  SELECT r.email_id INTO v_id FROM public.ingestion_receive('f1f1f1f1f1f1', 'fwd1', 'cliente@example.com', 'Fwd: Notificaciones Banreservas', now(), 'raw/fwd1') r;
  PERFORM pg_temp.eq(public.ingest_bank_transaction(v_id, jsonb_build_object('status', 'needs_review', 'confidence', 0.95,
    'parserVersion', 't', 'bankId', 'banreservas', 'templateId', 'card-purchase', 'reason', 'forwarded_email',
    'trace', '[{"field":"forwardedFrom","rule":"forward:headers","value":"notificaciones@banreservas.com"}]'::jsonb,
    'event', jsonb_build_object('bankId', 'banreservas', 'templateId', 'card-purchase', 'eventType', 'purchase',
      'amount', '288.52', 'currency', 'DOP', 'occurredOn', '2026-11-30', 'accountLast4', '3305', 'merchant', 'Tienda Demo'))),
    'needs_review', 'a forward waits for the user, even with known digits');
  SELECT * INTO e FROM public.inbound_emails WHERE id = v_id;
  PERFORM pg_temp.eq(e.reason_code, 'forwarded_email', 'its reason code');
  PERFORM pg_temp.eq(e.event->>'amount', '288.52', 'its event is kept for the form');
  PERFORM pg_temp.eq(e.transaction_id, NULL::uuid, 'nothing recorded');
  PERFORM pg_temp.eq((SELECT current_balance FROM public.accounts WHERE id = 'f1000000-0000-0000-0000-000000000001'), 5000::numeric, 'balance untouched');
END $$;
RESET ROLE;

ROLLBACK;
