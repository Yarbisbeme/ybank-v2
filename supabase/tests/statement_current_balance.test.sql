-- Statement current balance (migration 20261211200000): what the bank shows at the PDF's
-- generation date, apart from the period's closing balance.
-- Run against a LOCAL database only; rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000cb', 'current-balance@test.local');

-- An account of the person: a BHD savings ending in 0007, with 1,000.00, open before the
-- statement's period.
INSERT INTO public.accounts (id, user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance, last_4_digits, created_at) VALUES
  ('cb000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000cb', (SELECT id FROM public.institutions WHERE bank_code = 'bhd'),
   'BHD Ahorro', 'savings', 'DOP', NULL, 1000, 1000, '0007', '2026-10-01 12:00-04');

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000cb","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

-- A statement with a balance at the generation date, apart from the period's closing balance.
CREATE FUNCTION pg_temp.stmt(p_bank text, p_last4 text, p_current numeric, p_current_date date) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('sourceFormat', 'pdf', 'bankId', p_bank, 'product', 'account', 'last4', p_last4, 'currency', 'DOP',
    'periodStart', '2026-11-01', 'periodEnd', '2026-11-30', 'openingBalance', '1000.00', 'closingBalance', '1500.00',
    'currentBalance', p_current::text, 'currentBalanceDate', p_current_date::text,
    'lines', jsonb_build_array(
      jsonb_build_object('index', 0, 'date', '2026-11-20', 'amount', '500.00', 'direction', 'credit', 'description', 'DEPOSITO DEMO')))
$$;

-- ============ The preview tells the screen both balances ============
DO $$
DECLARE v_prev jsonb;
BEGIN
  -- CB1. A statement that prints the balance the bank shows today.
  v_prev := public.statement_preview(pg_temp.stmt('qik', '1122', 19184.75, '2026-12-11'));
  PERFORM pg_temp.eq(v_prev->'newAccount'->>'currentBalance', '19184.75', 'CB1 the proposal carries the balance the bank shows today');
  PERFORM pg_temp.eq(v_prev->'newAccount'->>'currentBalanceDate', '2026-12-11', 'CB1 and the day it belongs to');
  PERFORM pg_temp.eq((v_prev->'newAccount'->>'canCreate')::boolean, true, 'CB1 the account can still be created (the closing balance validates the history)');

  -- CB2. A statement without it (Popular: its "BALANCE AL CORTE" is the period's closing balance).
  v_prev := public.statement_preview((pg_temp.stmt('popular', '1123', NULL, NULL) - 'currentBalance') - 'currentBalanceDate');
  PERFORM pg_temp.eq(v_prev->'newAccount'->>'currentBalance', NULL::text, 'CB2 no balance today: nothing is said');
  PERFORM pg_temp.eq(v_prev->'newAccount'->>'currentBalanceDate', NULL::text, 'CB2 and no day either');
END $$;

-- ============ A new account ends up with the balance the bank shows ============
DO $$
DECLARE
  v_stmt jsonb;
  v_apply jsonb;
  v_acc uuid;
BEGIN
  v_stmt := pg_temp.stmt('qik', '2233', 19184.75, '2026-12-11');
  v_apply := public.statement_apply(v_stmt, jsonb_build_object(
    'createAccount', jsonb_build_object('name', 'Qik Ahorro', 'type', 'savings'),
    'currentBalance', 19184.75, 'currentBalanceDate', '2026-12-11'));
  v_acc := (v_apply->>'createdAccountId')::uuid;

  PERFORM pg_temp.eq((SELECT current_balance::numeric(12,2) FROM public.accounts WHERE id = v_acc), 19184.75, 'CB3 the new account holds what the bank shows today');
  PERFORM pg_temp.eq(round(public.account_balance_at(v_acc, '2026-11-30'), 2), 1500.00, 'CB3 at the end of the period it holds the statement closing balance');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.transactions WHERE account_id = v_acc AND is_balance_adjustment), 1::bigint, 'CB3 through one balance adjustment');
  PERFORM pg_temp.eq((SELECT date FROM public.transactions WHERE account_id = v_acc AND is_balance_adjustment), (now() AT TIME ZONE 'America/Santo_Domingo')::date, 'CB3 the adjustment is dated today');
  PERFORM pg_temp.eq((v_apply->>'balanceNow')::numeric(12,2), 19184.75, 'CB3 the answer says what the account holds now');
  PERFORM pg_temp.eq((v_apply->>'balanceAfter')::numeric(12,2), 1500.00, 'CB3 and what it held at the end of the period');
  PERFORM pg_temp.eq((SELECT current_balance FROM public.statement_imports WHERE account_id = v_acc), 19184.75, 'CB3 the import log keeps what the person confirmed');
  PERFORM pg_temp.eq((SELECT current_balance_date FROM public.statement_imports WHERE account_id = v_acc), '2026-12-11'::date, 'CB3 and the day the bank reported it');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() c WHERE c.account_id = v_acc AND c.difference <> 0), 0::bigint, 'CB3 its history matches');
END $$;

-- ============ An account that already exists can be brought up to date ============
DO $$
DECLARE
  v_stmt jsonb;
  v_apply jsonb;
  v_acc uuid := 'cb000000-0000-0000-0000-000000000001';
BEGIN
  -- CB4. Without the balance the bank shows today, nothing is adjusted.
  v_stmt := pg_temp.stmt('bhd', '0007', NULL, NULL);
  v_apply := public.statement_apply(v_stmt, '{}'::jsonb);
  PERFORM pg_temp.eq((SELECT count(*) FROM public.transactions WHERE account_id = v_acc AND is_balance_adjustment), 0::bigint, 'CB4 no adjustment when the person did not ask for one');
  -- Each import is read by the id statement_apply returns. Import ids are random uuids, so
  -- taking the highest id picked either of this account's two imports and failed half the runs.
  PERFORM pg_temp.eq((SELECT current_balance FROM public.statement_imports WHERE id = (v_apply->>'importId')::uuid), NULL::numeric, 'CB4 and the import log says nothing');

  -- CB5. With it: the account ends up with what the bank shows today.
  v_stmt := pg_temp.stmt('bhd', '0007', 2000.00, '2026-12-10');
  v_apply := public.statement_apply(v_stmt, jsonb_build_object('currentBalance', 2000.00, 'currentBalanceDate', '2026-12-10'));
  PERFORM pg_temp.eq((SELECT current_balance::numeric(12,2) FROM public.accounts WHERE id = v_acc), 2000.00, 'CB5 the account holds what the bank shows today');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.transactions WHERE account_id = v_acc AND is_balance_adjustment), 1::bigint, 'CB5 through one balance adjustment');
  PERFORM pg_temp.eq((SELECT date FROM public.transactions WHERE account_id = v_acc AND is_balance_adjustment), (now() AT TIME ZONE 'America/Santo_Domingo')::date, 'CB5 dated today, not on the statement day');
  PERFORM pg_temp.eq((SELECT current_balance FROM public.statement_imports WHERE id = (v_apply->>'importId')::uuid), 2000.00, 'CB5 the import log keeps it');
  PERFORM pg_temp.eq((SELECT current_balance_date FROM public.statement_imports WHERE id = (v_apply->>'importId')::uuid), '2026-12-10'::date, 'CB5 with the day the bank reported it');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() c WHERE c.account_id = v_acc AND c.difference <> 0), 0::bigint, 'CB5 its history matches');
END $$;

-- ============ A card: the debt, with its sign ============
DO $$
DECLARE
  v_stmt jsonb;
  v_apply jsonb;
  v_acc uuid;
BEGIN
  v_stmt := jsonb_build_object('sourceFormat', 'pdf', 'bankId', 'qik', 'product', 'credit_card', 'last4', '5566', 'currency', 'DOP',
    'periodStart', '2026-10-16', 'periodEnd', '2026-11-15', 'openingBalance', '2000.00', 'closingBalance', '2500.00',
    'currentBalance', '2800.00', 'currentBalanceDate', '2026-12-11',
    'cardStatement', jsonb_build_object('cutoffDate', '2026-11-15', 'creditLimit', '30000.00', 'statementBalancePrimary', '2500.00'),
    'lines', jsonb_build_array(
      jsonb_build_object('index', 0, 'date', '2026-10-20', 'amount', '1500.00', 'direction', 'debit', 'description', 'SUPERMERCADO DEMO'),
      jsonb_build_object('index', 1, 'date', '2026-11-05', 'amount', '1000.00', 'direction', 'credit', 'description', 'PAGO')));
  v_apply := public.statement_apply(v_stmt, jsonb_build_object('createAccount', '{}'::jsonb, 'currentBalance', 2800, 'currentBalanceDate', '2026-12-11'));
  v_acc := (v_apply->>'createdAccountId')::uuid;
  PERFORM pg_temp.eq((SELECT current_balance::numeric(12,2) FROM public.accounts WHERE id = v_acc), -2800.00, 'CB6 on a card the balance the bank shows is its debt');
  PERFORM pg_temp.eq((v_apply->>'balanceNow')::numeric(12,2), -2800.00, 'CB6 the answer says the same');
  PERFORM pg_temp.eq((SELECT type FROM public.transactions WHERE account_id = v_acc AND is_balance_adjustment), 'expense', 'CB6 the debt grew: the adjustment is an expense');
END $$;

-- ============ A statement older than today: the day is kept, the adjustment is today ============
DO $$
DECLARE
  v_stmt jsonb;
  v_apply jsonb;
  v_acc uuid;
BEGIN
  v_stmt := pg_temp.stmt('bhd', '7788', 3000.00, '2026-10-01');
  v_apply := public.statement_apply(v_stmt, jsonb_build_object(
    'createAccount', jsonb_build_object('name', 'BHD viejo', 'type', 'savings'),
    'currentBalance', 3000.00, 'currentBalanceDate', '2026-10-01'));
  v_acc := (v_apply->>'createdAccountId')::uuid;
  PERFORM pg_temp.eq((SELECT current_balance::numeric(12,2) FROM public.accounts WHERE id = v_acc), 3000.00, 'CB7 an old statement is accepted');
  PERFORM pg_temp.eq((SELECT date FROM public.transactions WHERE account_id = v_acc AND is_balance_adjustment), (now() AT TIME ZONE 'America/Santo_Domingo')::date, 'CB7 the adjustment is dated today');
  PERFORM pg_temp.eq((SELECT current_balance_date FROM public.statement_imports WHERE account_id = v_acc), '2026-10-01'::date, 'CB7 the import log keeps the old day');
END $$;

ROLLBACK;
