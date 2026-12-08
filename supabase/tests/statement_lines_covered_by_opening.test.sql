-- A statement line YBank never recorded, dated up to the account's balance anchor (the day it was
-- created, or its latest balance adjustment), is already inside that balance: 'covered', never
-- added (migration 20261208400000). Staging, 2026-12-08: a November statement on an account created
-- on 30 November added November's movements again and took a correct balance to -18,301.15.
-- Run against a LOCAL database only; rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000c9', 'covered@test.local');
-- Opened in YBank on 30 November with what the bank showed that day.
INSERT INTO public.accounts (id, user_id, institution_id, name, type, currency, initial_balance, current_balance, last_4_digits, created_at) VALUES
  ('c9000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c9', (SELECT id FROM public.institutions WHERE bank_code = 'scotiabank'),
   'Nómina', 'checking', 'DOP', 2000, 2000, '3344', '2026-11-30 17:39-04'),
-- Opened in October; its balance was adjusted to the bank's on 20 November.
  ('c9000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c9', (SELECT id FROM public.institutions WHERE bank_code = 'scotiabank'),
   'Ahorro', 'savings', 'DOP', 1000, 1000, '5566', '2026-10-01 09:00-04');

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c9","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  v_stmt jsonb;
  v_prev jsonb;
  v_before numeric;
  v_err text;
BEGIN
  -- After opening, the person recorded the 30 November withdrawal.
  PERFORM public.save_transaction(jsonb_build_object('type', 'expense', 'account_id', 'c9000000-0000-0000-0000-000000000001',
    'amount', 500, 'date', '2026-11-30', 'description', 'Retiro'));
  SELECT current_balance INTO v_before FROM public.accounts WHERE id = 'c9000000-0000-0000-0000-000000000001';

  -- The bank's November statement: two movements before the account existed in YBank, and the
  -- withdrawal YBank has.
  v_stmt := jsonb_build_object('sourceFormat', 'pdf', 'accountId', 'c9000000-0000-0000-0000-000000000001', 'currency', 'DOP',
    'periodStart', '2026-10-31', 'periodEnd', '2026-11-30',
    'lines', jsonb_build_array(
      jsonb_build_object('index', 0, 'date', '2026-11-02', 'amount', '18350.00', 'direction', 'debit', 'description', 'Deb Transf / Pago'),
      jsonb_build_object('index', 1, 'date', '2026-11-13', 'amount', '21795.73', 'direction', 'credit', 'description', 'CREDITO NOMINA'),
      jsonb_build_object('index', 2, 'date', '2026-11-30', 'amount', '500.00', 'direction', 'debit', 'description', 'Deb Retiro')));
  v_prev := public.statement_preview(v_stmt);

  PERFORM pg_temp.eq(v_prev->>'coveredUntil', '2026-11-30', 'C1 the anchor is the day the account was opened');
  PERFORM pg_temp.eq((SELECT string_agg(l->>'status', ',' ORDER BY (l->>'index')::int) FROM jsonb_array_elements(v_prev->'lines') l),
    'covered,covered,matched', 'C1 movements before opening are covered, the recorded one matched');
  PERFORM pg_temp.eq((v_prev->'summary'->>'missingCount')::int, 0, 'C1 nothing is missing');
  PERFORM pg_temp.eq((v_prev->'summary'->>'coveredCount')::int, 2, 'C1 two covered');

  -- Even if a screen sends a covered line, it is refused and nothing moves.
  BEGIN
    PERFORM public.statement_apply(v_stmt, jsonb_build_object('acceptLines', jsonb_build_array(jsonb_build_object('index', 0))));
    v_err := 'applied';
  EXCEPTION WHEN check_violation THEN
    v_err := 'refused';
  END;
  PERFORM pg_temp.eq(v_err, 'refused', 'C2 applying a covered line is refused');
  PERFORM pg_temp.eq((SELECT current_balance FROM public.accounts WHERE id = 'c9000000-0000-0000-0000-000000000001'), v_before, 'C2 the balance does not move');

  -- An adjustment anchors too: on 20 November the balance was set to the bank's.
  PERFORM public.set_account_balance('c9000000-0000-0000-0000-000000000002', 1500);
  UPDATE public.transactions SET date = '2026-11-20' WHERE account_id = 'c9000000-0000-0000-0000-000000000002' AND is_balance_adjustment;
  v_prev := public.statement_preview(jsonb_build_object('sourceFormat', 'pdf', 'accountId', 'c9000000-0000-0000-0000-000000000002', 'currency', 'DOP',
    'periodStart', '2026-11-01', 'periodEnd', '2026-11-30',
    'lines', jsonb_build_array(
      jsonb_build_object('index', 0, 'date', '2026-11-10', 'amount', '300.00', 'direction', 'debit', 'description', 'Antes del ajuste'),
      jsonb_build_object('index', 1, 'date', '2026-11-25', 'amount', '80.00', 'direction', 'debit', 'description', 'Después del ajuste'))));
  PERFORM pg_temp.eq(v_prev->>'coveredUntil', '2026-11-20', 'C3 the latest adjustment moves the anchor');
  PERFORM pg_temp.eq((SELECT string_agg(l->>'status', ',' ORDER BY (l->>'index')::int) FROM jsonb_array_elements(v_prev->'lines') l),
    'covered,missing', 'C3 before the adjustment covered, after it missing');

  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() c
                      JOIN public.accounts a ON a.id = c.account_id
                      WHERE a.user_id = '00000000-0000-0000-0000-0000000000c9' AND c.difference <> 0), 0::bigint,
    'every balance still matches its history');
END $$;

ROLLBACK;
