-- Phase A of statement and spreadsheet import (docs/propuestas/importar-estados-de-cuenta.md).
-- Scenarios A1-A12. Run against a LOCAL database (npm run test:sql). Rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000e1', 'e1@test.local'),
  ('00000000-0000-0000-0000-0000000000e2', 'e2@test.local');

INSERT INTO public.accounts (id, user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance, last_4_digits) VALUES
  ('e1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e1', (SELECT id FROM public.institutions WHERE bank_code = 'apap'), 'Ahorros APAP', 'savings', 'DOP', NULL, 10000, 10000, '4101'),
  ('e1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000e1', (SELECT id FROM public.institutions WHERE bank_code = 'lafise'), 'Ahorros LAFISE', 'savings', 'DOP', NULL, 5000, 5000, '4102'),
  ('e1000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000e1', (SELECT id FROM public.institutions WHERE bank_code = 'qik'), 'Tarjeta Qik', 'credit_card', 'DOP', 50000, 0, 0, '4103'),
  ('e2000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e2', (SELECT id FROM public.institutions WHERE bank_code = 'apap'), 'Ajena', 'savings', 'DOP', NULL, 2000, 2000, '9999');

-- The accounts exist since before the statements' period: lines up to the day an account was
-- created are inside its opening balance (covered), see statement_lines_covered_by_opening.test.sql.
UPDATE public.accounts SET created_at = '2026-10-01 12:00-04' WHERE user_id IN ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000e2');
INSERT INTO public.account_digit_aliases (account_id, user_id, last4, source) VALUES
  ('e1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e1', '7741', 'manual');

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  v_tx1 uuid;
  v_tx_tax uuid;
  v_tx_own uuid;
  v_tx_extra uuid;
  v_tx_card uuid;
  v_prev jsonb;
  v_apply jsonb;
  v_stmt jsonb;
  v_bal_before numeric;
  v_cnt_before bigint;
BEGIN
  -- Seed realistic movements on e1000000-...-0001 (Ahorros APAP):
  -- 1) Expense 500 on 2026-11-05 (bank posts on 2026-11-06 -> A3)
  v_tx1 := public.save_transaction(jsonb_build_object(
    'type', 'expense', 'account_id', 'e1000000-0000-0000-0000-000000000001',
    'amount', 500, 'date', '2026-11-05', 'description', 'Farmacia', 'payment_method', 'card'));

  -- A1. Account already reconciles when statement matches every movement.
  v_stmt := jsonb_build_object(
    'sourceFormat', 'csv',
    'accountId', 'e1000000-0000-0000-0000-000000000001',
    'currency', 'DOP',
    'periodStart', '2026-11-01',
    'periodEnd', '2026-11-10',
    'closingBalance', 9500,
    'lines', jsonb_build_array(
      jsonb_build_object('index', 0, 'date', '2026-11-05', 'amount', '500.00', 'direction', 'debit', 'description', 'Farmacia')
    )
  );
  v_prev := public.statement_preview(v_stmt);
  PERFORM pg_temp.eq((v_prev->'balance'->>'reconciles')::boolean, true, 'A1 reconciles when all match');
  PERFORM pg_temp.eq((v_prev->'summary'->>'matchedCount')::integer, 1, 'A1 1 matched');
  PERFORM pg_temp.eq((v_prev->'summary'->>'missingCount')::integer, 0, 'A1 0 missing');
  PERFORM pg_temp.eq((v_prev->'summary'->>'extraCount')::integer, 0, 'A1 0 extra');
  PERFORM pg_temp.eq((v_prev->>'alreadyImported')::boolean, false, 'A1 not imported yet');

  -- A3. Posting lag +-2 days: statement shows 2026-11-06 for 2026-11-05 purchase.
  v_prev := public.statement_preview(jsonb_build_object(
    'sourceFormat', 'csv',
    'accountId', 'e1000000-0000-0000-0000-000000000001',
    'currency', 'DOP',
    'periodStart', '2026-11-01',
    'periodEnd', '2026-11-10',
    'closingBalance', 9500,
    'lines', jsonb_build_array(
      jsonb_build_object('index', 0, 'date', '2026-11-06', 'amount', '500.00', 'direction', 'debit', 'description', 'FARMACIA POSTED')
    )
  ));
  PERFORM pg_temp.eq(v_prev->'lines'->0->>'status', 'matched', 'A3 posting lag +1 day recognized');
  PERFORM pg_temp.eq((v_prev->'lines'->0->>'matchedTransactionId')::uuid, v_tx1, 'A3 matched to Farmacia');

  -- A2 & A4. Statement has one existing (500) + two identical lines on 2026-11-08 (200 each), one
  -- already in YBank and one missing, plus one credit (1200) missing.
  PERFORM public.save_transaction(jsonb_build_object(
    'type', 'expense', 'account_id', 'e1000000-0000-0000-0000-000000000001',
    'amount', 200, 'date', '2026-11-08', 'description', 'Cafe 1', 'payment_method', 'card'));

  v_stmt := jsonb_build_object(
    'sourceFormat', 'xlsx',
    'bankId', 'apap',
    'accountId', 'e1000000-0000-0000-0000-000000000001',
    'currency', 'DOP',
    'periodStart', '2026-11-01',
    'periodEnd', '2026-11-10',
    'openingBalance', 10000,
    'closingBalance', 10300,
    'lines', jsonb_build_array(
      jsonb_build_object('index', 0, 'date', '2026-11-05', 'amount', '500.00', 'direction', 'debit', 'description', 'Farmacia'),
      jsonb_build_object('index', 1, 'date', '2026-11-08', 'amount', '200.00', 'direction', 'debit', 'description', 'Cafe 1'),
      jsonb_build_object('index', 2, 'date', '2026-11-08', 'amount', '200.00', 'direction', 'debit', 'description', 'Cafe 2'),
      jsonb_build_object('index', 3, 'date', '2026-11-09', 'amount', '1200.00', 'direction', 'credit', 'description', 'Reembolso', 'reference', 'REF-99')
    )
  );
  v_prev := public.statement_preview(v_stmt);
  PERFORM pg_temp.eq((v_prev->'summary'->>'matchedCount')::integer, 2, 'A4 only 1 of the two 200 lines matched');
  PERFORM pg_temp.eq((v_prev->'summary'->>'missingCount')::integer, 2, 'A4 second 200 + 1200 missing');
  PERFORM pg_temp.eq((v_prev->'balance'->>'difference')::numeric, 1000.00, 'A2 current difference is +1000 (10300 vs 9300)');
  PERFORM pg_temp.eq((v_prev->'balance'->>'reconcilesAfterMissing')::boolean, true, 'A2 reconciles if missing lines accepted');

  v_apply := public.statement_apply(v_stmt, jsonb_build_object(
    'acceptLines', jsonb_build_array(
      jsonb_build_object('index', 2, 'description', 'Cafe 2 corregido'),
      jsonb_build_object('index', 3)
    )
  ));
  PERFORM pg_temp.eq((v_apply->>'addedCount')::integer, 2, 'A2 added 2 lines');
  PERFORM pg_temp.eq((v_apply->>'balanceAfter')::numeric, 10300.00, 'A2 balanceAfter matches closingBalance');
  PERFORM pg_temp.eq(
    (SELECT count(*) FROM public.transactions WHERE id = ANY (ARRAY(SELECT jsonb_array_elements_text(v_apply->'transactionIds')::uuid)) AND origin = 'statement'),
    2::bigint,
    'A2 origin stored as statement'
  );

  -- A2b. Re-applying the same statement is idempotent (no new movements, balance unchanged).
  SELECT current_balance INTO v_bal_before FROM public.accounts WHERE id = 'e1000000-0000-0000-0000-000000000001';
  SELECT count(*) INTO v_cnt_before FROM public.transactions WHERE account_id = 'e1000000-0000-0000-0000-000000000001';
  v_apply := public.statement_apply(v_stmt, jsonb_build_object(
    'acceptLines', jsonb_build_array(jsonb_build_object('index', 2), jsonb_build_object('index', 3))
  ));
  PERFORM pg_temp.eq((v_apply->>'addedCount')::integer, 0, 'A2b idempotent re-apply adds 0');
  PERFORM pg_temp.eq((SELECT current_balance FROM public.accounts WHERE id = 'e1000000-0000-0000-0000-000000000001'), v_bal_before, 'A2b balance unchanged');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.transactions WHERE account_id = 'e1000000-0000-0000-0000-000000000001'), v_cnt_before, 'A2b count unchanged');

  v_prev := public.statement_preview(v_stmt);
  PERFORM pg_temp.eq((v_prev->>'alreadyImported')::boolean, true, 'A2b alreadyImported is true');
  PERFORM pg_temp.eq((v_prev->'summary'->>'missingCount')::integer, 0, 'A2b 0 missing on second preview');
  PERFORM pg_temp.eq((v_prev->'balance'->>'reconciles')::boolean, true, 'A2b now reconciles');

  -- A5. Taxed third-party transfer (DGII 0.20%): bank lists 1000.00 and 2.00 separately.
  v_tx_tax := public.save_transaction(jsonb_build_object(
    'type', 'transfer', 'account_id', 'e1000000-0000-0000-0000-000000000001',
    'amount', 1000, 'date', '2026-11-15', 'description', 'Pago a tercero', 'payment_method', 'transfer'));
  v_prev := public.statement_preview(jsonb_build_object(
    'sourceFormat', 'csv',
    'accountId', 'e1000000-0000-0000-0000-000000000001',
    'currency', 'DOP',
    'periodStart', '2026-11-11',
    'periodEnd', '2026-11-20',
    'closingBalance', 9298,
    'lines', jsonb_build_array(
      jsonb_build_object('index', 0, 'date', '2026-11-15', 'amount', '1000.00', 'direction', 'debit', 'description', 'ACH TERCERO'),
      jsonb_build_object('index', 1, 'date', '2026-11-15', 'amount', '2.00', 'direction', 'debit', 'description', 'IMPUESTO 0.15% / DGII')
    )
  ));
  PERFORM pg_temp.eq(v_prev->'lines'->0->>'status', 'matched', 'A5 principal transfer matched');
  PERFORM pg_temp.eq(v_prev->'lines'->1->>'status', 'matched_tax', 'A5 separate DGII line matched_tax');
  PERFORM pg_temp.eq((v_prev->'lines'->1->>'matchedTransactionId')::uuid, v_tx_tax, 'A5 tax line linked to transfer');
  PERFORM pg_temp.eq((v_prev->'summary'->>'missingCount')::integer, 0, 'A5 neither principal nor tax proposed');
  PERFORM pg_temp.eq((v_prev->'balance'->>'reconciles')::boolean, true, 'A5 balance reconciles');

  -- A6 & A7. Own-account transfer incoming to LAFISE (4102) + extra movement in YBank not on statement.
  v_tx_own := public.save_transaction(jsonb_build_object(
    'type', 'transfer', 'account_id', 'e1000000-0000-0000-0000-000000000001',
    'transfer_to_account_id', 'e1000000-0000-0000-0000-000000000002',
    'amount', 1500, 'date', '2026-11-22', 'description', 'Traspaso a LAFISE', 'payment_method', 'transfer'));
  v_tx_extra := public.save_transaction(jsonb_build_object(
    'type', 'expense', 'account_id', 'e1000000-0000-0000-0000-000000000002',
    'amount', 75, 'date', '2026-11-23', 'description', 'Sobrante en YBank', 'payment_method', 'cash'));

  v_prev := public.statement_preview(jsonb_build_object(
    'sourceFormat', 'csv',
    'last4', '4102',
    'currency', 'DOP',
    'periodStart', '2026-11-21',
    'periodEnd', '2026-11-25',
    'lines', jsonb_build_array(
      jsonb_build_object('index', 0, 'date', '2026-11-22', 'amount', '1500.00', 'direction', 'credit', 'description', 'CR TRASPASO')
    )
  ));
  PERFORM pg_temp.eq(v_prev->'account'->>'id', 'e1000000-0000-0000-0000-000000000002', 'A10 account found by last4');
  PERFORM pg_temp.eq(v_prev->'lines'->0->>'status', 'matched', 'A6 incoming own transfer matched on destination');
  PERFORM pg_temp.eq((v_prev->'summary'->>'extraCount')::integer, 1, 'A7 extra movement reported');
  PERFORM pg_temp.eq((v_prev->'extraInYbank'->0->>'id')::uuid, v_tx_extra, 'A7 extra points to Sobrante');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.transactions WHERE id = v_tx_extra), 1::bigint, 'A7 extra movement never deleted');

  -- A10b. Lookup via account_digit_aliases (7741 -> APAP 4101) and unknown last4 -> not_found.
  v_prev := public.statement_preview(jsonb_build_object(
    'sourceFormat', 'csv', 'last4', '7741', 'currency', 'DOP',
    'periodStart', '2026-11-01', 'periodEnd', '2026-11-02', 'lines', '[]'::jsonb
  ));
  PERFORM pg_temp.eq(v_prev->'account'->>'id', 'e1000000-0000-0000-0000-000000000001', 'A10b found via digit alias');

  v_prev := public.statement_preview(jsonb_build_object(
    'sourceFormat', 'csv', 'last4', '0000', 'currency', 'DOP',
    'periodStart', '2026-11-01', 'periodEnd', '2026-11-02',
    'lines', jsonb_build_array(jsonb_build_object('index', 0, 'date', '2026-11-01', 'amount', '100', 'direction', 'debit'))
  ));
  PERFORM pg_temp.eq(v_prev->>'accountStatus', 'not_found', 'A10c unknown digits returns not_found');
  PERFORM pg_temp.eq((v_prev->'summary'->>'missingCount')::integer, 1, 'A10c lines returned as missing');

  -- A8. Credit card balance sign convention + optional cardStatement recording.
  v_tx_card := public.save_transaction(jsonb_build_object(
    'type', 'expense', 'account_id', 'e1000000-0000-0000-0000-000000000003',
    'amount', 2400, 'date', '2026-11-12', 'description', 'Supermercado', 'payment_method', 'card'));
  v_stmt := jsonb_build_object(
    'sourceFormat', 'pdf',
    'bankId', 'qik',
    'last4', '4103',
    'currency', 'DOP',
    'periodStart', '2026-11-01',
    'periodEnd', '2026-11-20',
    'closingBalance', 3000,
    'cardStatement', jsonb_build_object(
      'cutoffDate', '2026-11-20',
      'statementBalancePrimary', '3000.00',
      'minimumPaymentPrimary', '450.00'
    ),
    'lines', jsonb_build_array(
      jsonb_build_object('index', 0, 'date', '2026-11-12', 'amount', '2400.00', 'direction', 'debit', 'description', 'SUPERMERCADO'),
      jsonb_build_object('index', 1, 'date', '2026-11-18', 'amount', '600.00', 'direction', 'debit', 'description', 'GASOLINA')
    )
  );
  v_prev := public.statement_preview(v_stmt);
  PERFORM pg_temp.eq((v_prev->'balance'->>'ybankBalanceAtEnd')::numeric, 2400.00, 'A8 credit card debt is positive');
  PERFORM pg_temp.eq((v_prev->'balance'->>'difference')::numeric, 600.00, 'A8 difference is 600');
  PERFORM pg_temp.eq((v_prev->'balance'->>'reconcilesAfterMissing')::boolean, true, 'A8 projected reconciles');

  v_apply := public.statement_apply(v_stmt, jsonb_build_object(
    'acceptLines', jsonb_build_array(jsonb_build_object('index', 1))
  ));
  PERFORM pg_temp.eq((v_apply->>'balanceAfter')::numeric, 3000.00, 'A8 card balanceAfter equals closingBalance');
  PERFORM pg_temp.eq((SELECT source FROM public.card_statements WHERE card_id = 'e1000000-0000-0000-0000-000000000003' AND cutoff_date = '2026-11-20'), 'statement', 'A8 card statement recorded with source statement');

  -- A9. Currency mismatch rejected.
  BEGIN
    PERFORM public.statement_preview(jsonb_build_object(
      'sourceFormat', 'csv', 'accountId', 'e1000000-0000-0000-0000-000000000001',
      'currency', 'USD', 'periodStart', '2026-11-01', 'periodEnd', '2026-11-10', 'lines', '[]'::jsonb
    ));
    RAISE EXCEPTION 'FAIL A9 expected currency mismatch';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL %' THEN RAISE; END IF;
    PERFORM pg_temp.eq(SQLERRM, 'El estado está en USD pero la cuenta seleccionada está en DOP', 'A9 currency mismatch rejected');
  END;

  -- A12. Direct writes to statement_imports are denied for authenticated.
  BEGIN
    INSERT INTO public.statement_imports (user_id, account_id, source_format, period_start, period_end, currency)
    VALUES ('00000000-0000-0000-0000-0000000000e1', 'e1000000-0000-0000-0000-000000000001', 'csv', '2026-11-01', '2026-11-02', 'DOP');
    RAISE EXCEPTION 'FAIL A12 expected permission denied';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL %' THEN RAISE; END IF;
    PERFORM pg_temp.eq(SQLSTATE, '42501', 'A12 direct INSERT denied');
  END;
END $$;

-- A11. Cross-user isolation: user e2 cannot preview, apply, or see e1's statement_imports.
RESET ROLE;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e2","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.statement_imports WHERE user_id = '00000000-0000-0000-0000-0000000000e1'), 0::bigint, 'A11 cannot read other user statement_imports');

  BEGIN
    PERFORM public.statement_preview(jsonb_build_object(
      'sourceFormat', 'csv', 'accountId', 'e1000000-0000-0000-0000-000000000001',
      'currency', 'DOP', 'periodStart', '2026-11-01', 'periodEnd', '2026-11-10', 'lines', '[]'::jsonb
    ));
    RAISE EXCEPTION 'FAIL A11 preview expected not found';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL %' THEN RAISE; END IF;
    PERFORM pg_temp.eq(SQLERRM, 'Cuenta no encontrada', 'A11 preview rejects foreign account');
  END;

  BEGIN
    PERFORM public.statement_apply(
      jsonb_build_object(
        'sourceFormat', 'csv', 'accountId', 'e1000000-0000-0000-0000-000000000001',
        'currency', 'DOP', 'periodStart', '2026-11-01', 'periodEnd', '2026-11-10', 'lines', '[]'::jsonb
      ),
      '{}'::jsonb
    );
    RAISE EXCEPTION 'FAIL A11 apply expected not found';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL %' THEN RAISE; END IF;
    PERFORM pg_temp.eq(SQLERRM, 'Cuenta no encontrada', 'A11 apply rejects foreign account');
  END;
END $$;

RESET ROLE;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint, 'every balance matches its history');
END $$;

ROLLBACK;
