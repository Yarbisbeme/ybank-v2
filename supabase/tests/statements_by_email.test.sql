-- Statement imports, phase F: statements that arrive by email (migration 20261209200000).
-- Run against a LOCAL database only; rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000f1', 'phase-f@test.local'),
  ('00000000-0000-0000-0000-0000000000f2', 'phase-f-other@test.local');

-- The reader's result for a statement email, as process-emails sends it.
INSERT INTO public.inbound_emails (id, user_id, dedupe_key, status)
VALUES ('f1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000f1', 'stmt-1', 'queued'),
       ('f1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000f2', 'stmt-2', 'queued');
SELECT pg_temp.eq(public.ingest_bank_transaction('f1000000-0000-0000-0000-000000000001',
  '{"status":"needs_review","bankId":"scotiabank","templateId":"account-statement","confidence":1,"reason":"statement_received","trace":[]}'::jsonb), 'needs_review',
  'F1 a statement email waits in the inbox');
SELECT pg_temp.eq((SELECT reason_code FROM public.inbound_emails WHERE id = 'f1000000-0000-0000-0000-000000000001'), 'statement_received', 'F1 as a statement notice');
SELECT public.ingest_bank_transaction('f1000000-0000-0000-0000-000000000002',
  '{"status":"needs_review","bankId":"scotiabank","templateId":"account-statement","confidence":1,"reason":"statement_received","trace":[]}'::jsonb);

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  v_stmt jsonb := jsonb_build_object('sourceFormat', 'pdf', 'bankId', 'scotiabank', 'product', 'account', 'last4', '7788', 'currency', 'DOP',
    'periodStart', '2026-11-01', 'periodEnd', '2026-11-30', 'openingBalance', '500.00', 'closingBalance', '700.00',
    'lines', jsonb_build_array(jsonb_build_object('index', 0, 'date', '2026-11-10', 'amount', '200.00', 'direction', 'credit', 'description', 'DEPOSITO')));
  v_err text;
BEGIN
  -- F2. Someone else's notice cannot be resolved with my import (and my import is not kept).
  BEGIN
    PERFORM public.statement_apply(v_stmt, jsonb_build_object('createAccount', '{}'::jsonb, 'inboundEmailId', 'f1000000-0000-0000-0000-000000000002'));
    v_err := 'applied';
  EXCEPTION WHEN no_data_found THEN v_err := 'refused';
  END;
  PERFORM pg_temp.eq(v_err, 'refused', 'F2 another person''s statement notice is refused');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.accounts WHERE last_4_digits = '7788'), 0::bigint, 'F2 and nothing is imported');

  -- F3. Importing it takes the notice out of the inbox.
  PERFORM public.statement_apply(v_stmt, jsonb_build_object('createAccount', '{}'::jsonb, 'inboundEmailId', 'f1000000-0000-0000-0000-000000000001'));
  PERFORM pg_temp.eq((SELECT status FROM public.inbound_emails WHERE id = 'f1000000-0000-0000-0000-000000000001'), 'dismissed', 'F3 the notice leaves the inbox with the import');

  -- F4. The same notice twice: the second import is refused whole.
  BEGIN
    PERFORM public.statement_apply(v_stmt || jsonb_build_object('last4', '7789'),
      jsonb_build_object('createAccount', '{}'::jsonb, 'inboundEmailId', 'f1000000-0000-0000-0000-000000000001'));
    v_err := 'applied';
  EXCEPTION WHEN no_data_found THEN v_err := 'refused';
  END;
  PERFORM pg_temp.eq(v_err, 'refused', 'F4 an already resolved notice is refused');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.accounts WHERE last_4_digits = '7789'), 0::bigint, 'F4 and nothing is imported');
END $$;

ROLLBACK;
