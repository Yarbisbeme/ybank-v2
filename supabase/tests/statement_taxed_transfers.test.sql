-- Card payments and transfers to someone else from a statement, with their DGII tax (migration
-- 20261208800000). Run against a LOCAL database only; rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

CREATE FUNCTION pg_temp.bal(p uuid) RETURNS numeric LANGUAGE sql AS $$ SELECT current_balance FROM public.accounts WHERE id = p $$;
CREATE FUNCTION pg_temp.diffs() RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM public.account_balance_check() c JOIN public.accounts a ON a.id = c.account_id
  WHERE a.user_id = '00000000-0000-0000-0000-0000000000e8' AND c.difference <> 0
$$;
CREATE FUNCTION pg_temp.line(p_preview jsonb, p_index int) RETURNS jsonb LANGUAGE sql AS $$
  SELECT l FROM jsonb_array_elements(p_preview->'lines') l WHERE (l->>'index')::int = p_index
$$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000e8', 'taxed@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, credit_limit, initial_balance, current_balance, created_at) VALUES
  ('e8000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e8', 'Nómina', 'checking', 'DOP', NULL, 50000, 50000, '2026-10-01 09:00-04'),
  ('e8000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000e8', 'Tarjeta', 'credit_card', 'DOP', 20000, -5000, -5000, '2026-10-01 09:00-04'),
  -- Added to YBank on 30 November with what the bank showed then.
  ('e8000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000e8', 'Tarjeta nueva', 'credit_card', 'DOP', 10000, -1000, -1000, '2026-11-30 18:00-04');

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e8","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  nomina uuid := 'e8000000-0000-0000-0000-000000000001';
  tarjeta uuid := 'e8000000-0000-0000-0000-000000000002';
  nueva uuid := 'e8000000-0000-0000-0000-000000000003';
  v_stmt jsonb;
  v_prev jsonb;
  v_apply jsonb;
  v_err text;
BEGIN
  v_stmt := jsonb_build_object('sourceFormat', 'pdf', 'accountId', nomina, 'currency', 'DOP',
    'periodStart', '2026-11-01', 'periodEnd', '2026-11-30',
    'lines', jsonb_build_array(
      jsonb_build_object('index', 0, 'date', '2026-11-05', 'amount', '3000.00', 'direction', 'debit', 'description', 'PAGO TARJETA DE CREDITO'),
      jsonb_build_object('index', 1, 'date', '2026-11-05', 'amount', '6.00', 'direction', 'debit', 'description', 'IMPUESTO DGII 0.15%'),
      jsonb_build_object('index', 2, 'date', '2026-11-10', 'amount', '1503.00', 'direction', 'debit', 'description', 'Transferencia a tercero'),
      jsonb_build_object('index', 3, 'date', '2026-11-11', 'amount', '2.50', 'direction', 'debit', 'description', 'Pago tarjeta'),
      jsonb_build_object('index', 4, 'date', '2026-11-20', 'amount', '500.00', 'direction', 'debit', 'description', 'Pago tarjeta')));
  v_prev := public.statement_preview(v_stmt);

  -- T1. The preview pairs the payment with its tax line and says what a one-line total holds.
  PERFORM pg_temp.eq((pg_temp.line(v_prev, 0)->>'taxLineIndex')::int, 1, 'T1 the payment knows its tax line');
  PERFORM pg_temp.eq((pg_temp.line(v_prev, 1)->>'taxOfIndex')::int, 0, 'T1 the tax line knows its payment');
  PERFORM pg_temp.eq((pg_temp.line(v_prev, 0)->>'looksLikeCardPayment')::boolean, true, 'T1 it reads as a card payment');
  PERFORM pg_temp.eq(pg_temp.line(v_prev, 2)->>'netAmount', '1500.00', 'T1 a total of 1,503.00 is a 1,500.00 payment plus its tax');
  PERFORM pg_temp.eq(pg_temp.line(v_prev, 3)->>'netAmountCard', NULL::text, 'T1 2.50 cannot be payment + tax to the cent');

  -- T2. A total that cannot be split is refused as a card payment (the screen offers an expense).
  BEGIN
    PERFORM public.statement_apply(v_stmt, jsonb_build_object('acceptLines', jsonb_build_array(jsonb_build_object('index', 3, 'cardAccountId', tarjeta))));
    v_err := 'applied';
  EXCEPTION WHEN check_violation THEN v_err := 'refused';
  END;
  PERFORM pg_temp.eq(v_err, 'refused', 'T2 a total that does not split exactly is not guessed');

  -- T3. Apply: the card payment (its tax line sent too, by mistake), a third party, a covered card.
  v_apply := public.statement_apply(v_stmt, jsonb_build_object('acceptLines', jsonb_build_array(
    jsonb_build_object('index', 0, 'cardAccountId', tarjeta),
    jsonb_build_object('index', 1),
    jsonb_build_object('index', 2, 'thirdParty', true),
    jsonb_build_object('index', 4, 'cardAccountId', nueva))));
  PERFORM pg_temp.eq((v_apply->>'addedCount')::int || ' ' || (v_apply->>'taxIncludedCount')::int, '3 1', 'T3 three transfers, the tax line included in its payment');

  -- Nómina: 3,000 + 6 tax, 1,500 + 3 tax, 499 + 1 tax = exactly what the statement says.
  PERFORM pg_temp.eq(pg_temp.bal(nomina), 44991::numeric, 'T3 the account pays exactly the statement''s lines, tax once');
  PERFORM pg_temp.eq(pg_temp.bal(tarjeta), -2000::numeric, 'T3 the card receives the payment, not the tax');
  PERFORM pg_temp.eq(pg_temp.bal(nueva), -1000::numeric, 'T3 a card added after the payment already had it: it does not move');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.transactions WHERE account_id = nomina AND transfer_to_account_id IS NULL AND transfer_kind = 'third_party'), 1::bigint,
    'T3 the third party is a taxed transfer, not two loose expenses');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.transactions WHERE account_id = nomina AND type = 'expense'), 0::bigint, 'T3 no tax recorded as an expense');
  PERFORM pg_temp.eq(pg_temp.diffs(), 0::bigint, 'T3 every balance matches its history');

  -- T4. The statement again: the payments and their tax are all found.
  v_prev := public.statement_preview(v_stmt);
  PERFORM pg_temp.eq((SELECT string_agg(l->>'status', ',' ORDER BY (l->>'index')::int) FROM jsonb_array_elements(v_prev->'lines') l),
    'matched,matched_tax,matched,missing,matched', 'T4 a second preview finds every payment and its tax (only the 2.50 is left)');
END $$;

ROLLBACK;
