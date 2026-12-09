-- Statement imports, phase D: create the account from its statement (migration 20261209100000).
-- Run against a LOCAL database only; rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000a9', 'phase-d@test.local');

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a9","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  v_stmt jsonb;
  v_prev jsonb;
  v_apply jsonb;
  v_acc uuid;
  v_err text;
  v_count bigint;
BEGIN
  -- D1. A Scotiabank statement of an account YBank does not have.
  v_stmt := jsonb_build_object('sourceFormat', 'pdf', 'bankId', 'scotiabank', 'product', 'account', 'last4', '3344', 'currency', 'DOP',
    'periodStart', '2026-11-01', 'periodEnd', '2026-11-30', 'openingBalance', '1000.00', 'closingBalance', '2630.00',
    'lines', jsonb_build_array(
      jsonb_build_object('index', 0, 'date', '2026-11-02', 'amount', '3000.00', 'direction', 'debit', 'description', 'Deb Transf / Pago'),
      jsonb_build_object('index', 1, 'date', '2026-11-13', 'amount', '5000.00', 'direction', 'credit', 'description', 'CREDITO NOMINA'),
      jsonb_build_object('index', 2, 'date', '2026-11-16', 'amount', '70.00', 'direction', 'debit', 'description', 'CARGO POR SERVICIO'),
      jsonb_build_object('index', 3, 'date', '2026-11-30', 'amount', '1200.00', 'direction', 'credit', 'description', 'CREDITO SCOTIADIRECT'),
      jsonb_build_object('index', 4, 'date', '2026-11-30', 'amount', '1500.00', 'direction', 'debit', 'description', 'Deb Retiro')));
  v_prev := public.statement_preview(v_stmt);
  PERFORM pg_temp.eq(v_prev->>'accountStatus', 'not_found', 'D1 no such account');
  PERFORM pg_temp.eq((v_prev->'newAccount'->>'canCreate')::boolean, true, 'D1 the preview offers to create it');
  PERFORM pg_temp.eq(v_prev->'newAccount'->>'type' || ' ' || (v_prev->'newAccount'->>'last4') || ' ' || (v_prev->'newAccount'->>'openingBalance'),
    'savings 3344 1000.00', 'D1 with its type, digits and opening balance');

  -- D2. Create it, with what the bank shows today.
  v_apply := public.statement_apply(v_stmt, jsonb_build_object('createAccount', jsonb_build_object('name', 'Nómina Scotia', 'type', 'checking'),
    'currentBalance', 4100));
  v_acc := (v_apply->>'createdAccountId')::uuid;
  PERFORM pg_temp.eq(v_acc IS NOT NULL, true, 'D2 the account is created');
  PERFORM pg_temp.eq((SELECT name || ' ' || type || ' ' || initial_balance::numeric(12,2) || ' ' || history_from FROM public.accounts WHERE id = v_acc),
    'Nómina Scotia checking 1000.00 2026-11-01', 'D2 named, opening balance as of the period''s first day');
  PERFORM pg_temp.eq((v_apply->>'addedCount')::int, 5, 'D2 every line is its history');
  PERFORM pg_temp.eq(round(public.account_balance_at(v_acc, '2026-11-30'), 2), 2630.00, 'D2 at the end of the period it is the statement''s closing balance');
  PERFORM pg_temp.eq((SELECT current_balance::numeric(12,2) FROM public.accounts WHERE id = v_acc), 4100.00, 'D2 today it is what the bank shows today');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.transactions WHERE account_id = v_acc AND is_balance_adjustment), 1::bigint, 'D2 through one balance adjustment');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() c WHERE c.account_id = v_acc AND c.difference <> 0), 0::bigint, 'D2 its history matches');
  v_prev := public.statement_preview(v_stmt || jsonb_build_object('accountId', v_acc));
  PERFORM pg_temp.eq((v_prev->'summary'->>'missingCount')::int, 0, 'D2 the statement again: nothing missing');

  -- D3. APAP prints no opening balance: it is computed.
  v_stmt := jsonb_build_object('sourceFormat', 'pdf', 'bankId', 'apap', 'product', 'account', 'last4', '9876', 'currency', 'DOP',
    'periodStart', '2026-11-01', 'periodEnd', '2026-11-30', 'closingBalance', '2350.25',
    'lines', jsonb_build_array(
      jsonb_build_object('index', 0, 'date', '2026-11-02', 'amount', '1500.00', 'direction', 'credit', 'description', 'Credito Acuerdo'),
      jsonb_build_object('index', 1, 'date', '2026-11-10', 'amount', '400.00', 'direction', 'debit', 'description', 'Retiro Cajero')));
  v_prev := public.statement_preview(v_stmt);
  PERFORM pg_temp.eq(v_prev->'newAccount'->>'openingBalance' || ' ' || (v_prev->'newAccount'->>'openingComputed'), '1250.25 true', 'D3 APAP: opening = closing - credits + debits');
  v_apply := public.statement_apply(v_stmt, jsonb_build_object('createAccount', '{}'::jsonb));
  PERFORM pg_temp.eq((SELECT current_balance::numeric(12,2) FROM public.accounts WHERE id = (v_apply->>'createdAccountId')::uuid), 2350.25,
    'D3 created at the closing balance (no balance for today given)');

  -- D4. A card: its debt, limit and cut-off day.
  v_stmt := jsonb_build_object('sourceFormat', 'pdf', 'bankId', 'qik', 'product', 'credit_card', 'last4', '5555', 'currency', 'DOP',
    'periodStart', '2026-10-16', 'periodEnd', '2026-11-15', 'openingBalance', '2000.00', 'closingBalance', '2500.00',
    'cardStatement', jsonb_build_object('cutoffDate', '2026-11-15', 'creditLimit', '30000.00', 'statementBalancePrimary', '2500.00'),
    'lines', jsonb_build_array(
      jsonb_build_object('index', 0, 'date', '2026-10-20', 'amount', '1500.00', 'direction', 'debit', 'description', 'SUPERMERCADO DEMO'),
      jsonb_build_object('index', 1, 'date', '2026-11-05', 'amount', '1000.00', 'direction', 'credit', 'description', 'PAGO')));
  v_apply := public.statement_apply(v_stmt, jsonb_build_object('createAccount', '{}'::jsonb, 'currentBalance', 2800));
  PERFORM pg_temp.eq((SELECT type || ' ' || credit_limit::numeric(12,2) || ' ' || cutoff_day || ' ' || current_balance::numeric(12,2) FROM public.accounts WHERE id = (v_apply->>'createdAccountId')::uuid),
    'credit_card 30000.00 15 -2800.00', 'D4 a card with its limit and cut-off; today''s debt is 2,800');
  PERFORM pg_temp.eq(round(-public.account_balance_at((v_apply->>'createdAccountId')::uuid, '2026-11-15'), 2), 2500.00, 'D4 its debt at the cut-off is the statement''s');

  -- D5. A statement whose lines do not reach its closing balance creates nothing.
  SELECT count(*) INTO v_count FROM public.accounts;
  BEGIN
    PERFORM public.statement_apply(jsonb_build_object('sourceFormat', 'pdf', 'bankId', 'bhd', 'product', 'account', 'last4', '0025', 'currency', 'DOP',
      'periodStart', '2026-11-01', 'periodEnd', '2026-11-30', 'openingBalance', '1000.00', 'closingBalance', '9999.00',
      'lines', jsonb_build_array(jsonb_build_object('index', 0, 'date', '2026-11-05', 'amount', '500.00', 'direction', 'credit', 'description', 'DEPOSITO'))),
      jsonb_build_object('createAccount', '{}'::jsonb));
    v_err := 'applied';
  EXCEPTION WHEN check_violation THEN v_err := 'refused';
  END;
  PERFORM pg_temp.eq(v_err, 'refused', 'D5 a statement that does not add up is refused');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.accounts), v_count, 'D5 and no account is left behind');

  -- D6. A dual-currency card is refused for now (owner's decision).
  BEGIN
    PERFORM public.statement_apply(jsonb_build_object('sourceFormat', 'pdf', 'bankId', 'lafise', 'product', 'credit_card', 'last4', '4321', 'currency', 'DOP',
      'periodStart', '2026-10-11', 'periodEnd', '2026-11-10', 'openingBalance', '0.00', 'closingBalance', '0.00',
      'cardStatement', jsonb_build_object('creditLimit', '20000.00', 'statementBalancePrimary', '0.00', 'statementBalanceSecondary', '12.99'),
      'lines', '[]'::jsonb), jsonb_build_object('createAccount', '{}'::jsonb));
    v_err := 'applied';
  EXCEPTION WHEN check_violation THEN v_err := 'refused';
  END;
  PERFORM pg_temp.eq(v_err, 'refused', 'D6 a dual-currency card is not created from a statement yet');
END $$;

ROLLBACK;
