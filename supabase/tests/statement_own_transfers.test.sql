-- Transfers between own accounts in statement imports (migration 20261208700000). Run against a
-- LOCAL database only; rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

CREATE FUNCTION pg_temp.bal(p uuid) RETURNS numeric LANGUAGE sql AS $$ SELECT current_balance FROM public.accounts WHERE id = p $$;
CREATE FUNCTION pg_temp.diffs() RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM public.account_balance_check() c JOIN public.accounts a ON a.id = c.account_id
  WHERE a.user_id = '00000000-0000-0000-0000-0000000000f7' AND c.difference <> 0
$$;
CREATE FUNCTION pg_temp.line(p_preview jsonb, p_index int) RETURNS jsonb LANGUAGE sql AS $$
  SELECT l FROM jsonb_array_elements(p_preview->'lines') l WHERE (l->>'index')::int = p_index
$$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000f7', 'own-transfers@test.local');
INSERT INTO public.profiles (id, full_name) VALUES ('00000000-0000-0000-0000-0000000000f7', 'Cliente Demo')
  ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name;
INSERT INTO public.accounts (id, user_id, name, type, currency, credit_limit, initial_balance, current_balance, created_at) VALUES
  ('f7000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000f7', 'Nómina', 'checking', 'DOP', NULL, 50000, 50000, '2026-10-01 09:00-04'),
  ('f7000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000f7', 'LAFISE DOP', 'savings', 'DOP', NULL, 1000, 1000, '2026-10-01 09:00-04'),
  -- Opened in YBank on 30 November, with what the bank showed that day.
  ('f7000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000f7', 'Ahorro nuevo', 'savings', 'DOP', NULL, 25000, 25000, '2026-11-30 18:00-04'),
  ('f7000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000f7', 'Tarjeta', 'credit_card', 'DOP', 20000, 0, 0, '2026-10-01 09:00-04');

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f7","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  nomina uuid := 'f7000000-0000-0000-0000-000000000001';
  lafise uuid := 'f7000000-0000-0000-0000-000000000002';
  nuevo uuid := 'f7000000-0000-0000-0000-000000000003';
  tarjeta uuid := 'f7000000-0000-0000-0000-000000000004';
  v_income uuid;
  v_expense uuid;
  v_stmt jsonb;
  v_prev jsonb;
  v_apply jsonb;
  v_count bigint;
  v_err text;
BEGIN
  -- LAFISE already has the arrival of the first transfer (its own "Transferencia recibida" email),
  -- and an expense that was really money sent to Nómina.
  v_income := public.save_transaction(jsonb_build_object('type', 'income', 'account_id', lafise, 'amount', 18350,
    'description', 'De Cliente Demo', 'date', '2026-11-02'));
  v_expense := public.save_transaction(jsonb_build_object('type', 'expense', 'account_id', lafise, 'amount', 300,
    'description', 'Transferencia', 'date', '2026-11-14'));

  v_stmt := jsonb_build_object('sourceFormat', 'pdf', 'accountId', nomina, 'currency', 'DOP',
    'periodStart', '2026-10-31', 'periodEnd', '2026-11-30',
    'lines', jsonb_build_array(
      jsonb_build_object('index', 0, 'date', '2026-11-02', 'amount', '18350.00', 'direction', 'debit', 'description', 'Deb Transf / Pago'),
      jsonb_build_object('index', 1, 'date', '2026-11-13', 'amount', '21700.00', 'direction', 'debit', 'description', 'Deb Transf / Pago'),
      jsonb_build_object('index', 2, 'date', '2026-11-14', 'amount', '500.00', 'direction', 'debit', 'description', 'Transferencia a ahorro'),
      jsonb_build_object('index', 3, 'date', '2026-11-15', 'amount', '300.00', 'direction', 'credit', 'description', 'CREDITO TRANSFERENCIA'),
      jsonb_build_object('index', 4, 'date', '2026-11-16', 'amount', '70.00', 'direction', 'debit', 'description', 'CARGO POR SERVICIO')));
  v_prev := public.statement_preview(v_stmt);

  -- P1. The preview says which lines are transfers and where the other side is.
  PERFORM pg_temp.eq(pg_temp.line(v_prev, 0)->>'suggestedJoinId', v_income::text, 'P1 money out joined with the income LAFISE already has');
  PERFORM pg_temp.eq((pg_temp.line(v_prev, 0)->>'looksLikeTransfer')::boolean, true, 'P1 it looks like a transfer');
  PERFORM pg_temp.eq(pg_temp.line(v_prev, 1)->>'suggestedJoinId', NULL::text, 'P1 no other side for the second one');
  PERFORM pg_temp.eq((pg_temp.line(v_prev, 1)->>'looksLikeTransfer')::boolean, true, 'P1 but its text says transfer');
  PERFORM pg_temp.eq(pg_temp.line(v_prev, 3)->>'suggestedJoinId', v_expense::text, 'P1 money in joined with the expense on LAFISE');
  PERFORM pg_temp.eq((pg_temp.line(v_prev, 4)->>'looksLikeTransfer')::boolean, false, 'P1 a service charge is not a transfer');

  -- P2. Cards cannot be chosen as the other account here, and only candidates can be joined.
  BEGIN
    PERFORM public.statement_apply(v_stmt, jsonb_build_object('acceptLines', jsonb_build_array(jsonb_build_object('index', 2, 'ownAccountId', tarjeta))));
    v_err := 'applied';
  EXCEPTION WHEN check_violation THEN v_err := 'refused';
  END;
  PERFORM pg_temp.eq(v_err, 'refused', 'P2 a card is not offered as the other account');
  BEGIN
    PERFORM public.statement_apply(v_stmt, jsonb_build_object('acceptLines', jsonb_build_array(jsonb_build_object('index', 1, 'joinTransactionId', v_income))));
    v_err := 'applied';
  EXCEPTION WHEN check_violation THEN v_err := 'refused';
  END;
  PERFORM pg_temp.eq(v_err, 'refused', 'P2 a movement that is not this line''s candidate cannot be joined');

  -- P3. Apply: join both, send one to the new account (covered), one to LAFISE, keep the charge.
  SELECT count(*) INTO v_count FROM public.transactions;
  v_apply := public.statement_apply(v_stmt, jsonb_build_object('acceptLines', jsonb_build_array(
    jsonb_build_object('index', 0, 'joinTransactionId', v_income),
    jsonb_build_object('index', 1, 'ownAccountId', nuevo),
    jsonb_build_object('index', 2, 'ownAccountId', lafise),
    jsonb_build_object('index', 3, 'joinTransactionId', v_expense),
    jsonb_build_object('index', 4))));
  PERFORM pg_temp.eq((v_apply->>'joinedCount')::int || ' ' || (v_apply->>'addedCount')::int, '2 3', 'P3 two joined, three added');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.transactions) - v_count, 3::bigint, 'P3 joining adds no movement');

  -- Nómina: -18350 -21700 -500 +300 -70. LAFISE: keeps 18350 and lost 300 as before, +500 now.
  PERFORM pg_temp.eq(pg_temp.bal(nomina), 9680::numeric, 'P3 the statement''s account moves as the bank says');
  PERFORM pg_temp.eq(pg_temp.bal(lafise), 19550::numeric, 'P3 LAFISE: the joined movements do not move it again; the new transfer does');
  PERFORM pg_temp.eq(pg_temp.bal(nuevo), 25000::numeric, 'P3 the account opened after the transfer already had it: it does not move');
  PERFORM pg_temp.eq((SELECT type || ' ' || account_id::text || ' ' || transfer_to_account_id::text FROM public.transactions WHERE id = v_income),
    'transfer ' || nomina || ' ' || lafise, 'P3 the income became the transfer Nómina -> LAFISE');
  PERFORM pg_temp.eq((SELECT type || ' ' || account_id::text || ' ' || transfer_to_account_id::text FROM public.transactions WHERE id = v_expense),
    'transfer ' || lafise || ' ' || nomina, 'P3 the expense became the transfer LAFISE -> Nómina');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.transactions WHERE transfer_to_account_id = nuevo AND covered_side = 'destination'), 1::bigint,
    'P3 the transfer to the new account has its destination covered');
  PERFORM pg_temp.eq(pg_temp.diffs(), 0::bigint, 'P3 every balance matches its history');

  -- P4. The same statement again: nothing left to add.
  v_prev := public.statement_preview(v_stmt);
  PERFORM pg_temp.eq((v_prev->'summary'->>'missingCount')::int, 0, 'P4 a second preview finds nothing missing');
END $$;

ROLLBACK;
