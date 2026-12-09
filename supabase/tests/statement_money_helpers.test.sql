-- Direct tests for the money arithmetic behind statement import:
--   amount_before_transfer_tax (principal from a taxed total), statement_opening_balance (balance before
--   the first line) and account_balance_anchor (the date up to which history may not change a balance).
-- They were only reached through statement_preview/statement_apply. Here the edge cases are pinned:
-- tax rate by date, exemptions, totals no principal can produce, card vs account sign, the RD-time anchor.
-- Run against a LOCAL database only:
--   docker exec -i supabase_db_ybank-v2 psql -U postgres -v ON_ERROR_STOP=1 -qtA < supabase/tests/statement_money_helpers.test.sql
-- Everything runs inside a transaction that is rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

-- ---------------------------------------------------------------- amount_before_transfer_tax
-- 0.20 % from 2026-07-03, 0.15 % before (tax_rules).
SELECT pg_temp.eq(public.amount_before_transfer_tax(1002.00, '2026-11-10', 'third_party'), 1000.00::numeric,
  'net: 1002.00 at 0.20 % -> 1000.00');
SELECT pg_temp.eq(public.amount_before_transfer_tax(1001.50, '2026-01-10', 'third_party'), 1000.00::numeric,
  'net: 1001.50 at 0.15 % (before the rate change) -> 1000.00');
SELECT pg_temp.eq(public.amount_before_transfer_tax(1001.00, '2026-11-10', 'third_party'), 999.00::numeric,
  'net: a total that is not principal+tax of a round number still finds its principal (999.00 + 2.00)');
SELECT pg_temp.eq(public.amount_before_transfer_tax(10.02, '2026-11-10', 'own_credit_card_payment'), 10.00::numeric,
  'net: a card payment is taxed too');
-- Exempt or untaxed: the total is the principal, rounded to cents.
SELECT pg_temp.eq(public.amount_before_transfer_tax(1002.00, '2026-11-10', 'own_accounts'), 1002.00::numeric,
  'net: own_accounts is exempt -> total unchanged');
SELECT pg_temp.eq(public.amount_before_transfer_tax(1002.00, '2026-11-10', 'external_wallet'), 1002.00::numeric,
  'net: external_wallet is exempt -> total unchanged');
SELECT pg_temp.eq(public.amount_before_transfer_tax(1002.004, '2026-11-10', NULL), 1002.00::numeric,
  'net: no transfer kind -> total rounded to cents');
-- Every principal p gives p + round(0.002 p, 2): 2.49 -> 2.49 and 2.50 -> 2.51, so 2.50 is no taxed total.
SELECT pg_temp.eq(public.amount_before_transfer_tax(2.50, '2026-11-10', 'third_party'), NULL::numeric,
  'net: a total no principal can produce -> NULL (the caller must not invent one)');
SELECT pg_temp.eq(public.amount_before_transfer_tax(2.51, '2026-11-10', 'third_party'), 2.50::numeric,
  'net: its neighbour 2.51 -> 2.50');
-- Round trip over a range of principals: net(p + tax(p)) = p.
SELECT pg_temp.eq(
  (SELECT count(*) FROM generate_series(1, 2000) g(c), LATERAL (SELECT (c * 1.37)::numeric(12,2) AS p) x
    WHERE public.amount_before_transfer_tax(x.p + round(x.p * 0.0020, 2), '2026-11-10', 'third_party') IS DISTINCT FROM x.p),
  0::bigint, 'net: round trip p -> p + tax -> p holds for 2000 principals');

-- ---------------------------------------------------------------- statement_opening_balance
SELECT pg_temp.eq(public.statement_opening_balance('{"product":"account","openingBalance":"500.00","closingBalance":"9.00","lines":[{"amount":"1","direction":"credit"}]}'),
  500.00::numeric, 'opening: a printed opening balance wins over the computed one');
SELECT pg_temp.eq(public.statement_opening_balance('{"product":"account","openingBalance":"","closingBalance":"1200.00","lines":[{"amount":"300.00","direction":"credit"},{"amount":"100.00","direction":"debit"}]}'),
  1000.00::numeric, 'opening: account, empty printed value -> closing - credits + debits (1200 - 300 + 100)');
SELECT pg_temp.eq(public.statement_opening_balance('{"product":"credit_card","closingBalance":"800.00","lines":[{"amount":"300.00","direction":"debit"},{"amount":"50.00","direction":"credit"}]}'),
  550.00::numeric, 'opening: card balance is debt -> closing - charges + payments (800 - 300 + 50)');
SELECT pg_temp.eq(public.statement_opening_balance('{"product":"account","closingBalance":"75.25"}'),
  75.25::numeric, 'opening: no lines -> the closing balance');
SELECT pg_temp.eq(public.statement_opening_balance('{"product":"account","lines":[{"amount":"1","direction":"credit"}]}'),
  NULL::numeric, 'opening: neither opening nor closing -> NULL');

-- ---------------------------------------------------------------- account_balance_anchor
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000f1', 'anchor@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance, history_from, created_at) VALUES
  ('f1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000f1', 'Con historial', 'savings', 'DOP', 0, 0, '2026-11-01', '2026-11-20 12:00+00'),
  -- 03:00 UTC is still the previous day in Santo Domingo (UTC-4).
  ('f1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000f1', 'Sin historial', 'savings', 'DOP', 0, 0, NULL, '2026-11-05 03:00+00');

SELECT pg_temp.eq(public.account_balance_anchor('f1000000-0000-0000-0000-000000000001'), '2026-10-31'::date,
  'anchor: history_from - 1 day');
SELECT pg_temp.eq(public.account_balance_anchor('f1000000-0000-0000-0000-000000000002'), '2026-11-04'::date,
  'anchor: no history_from -> creation date in RD time (03:00 UTC is the day before)');

-- A later ordinary movement does not move the anchor; a later balance adjustment does.
INSERT INTO public.transactions (user_id, account_id, type, amount, description, date) VALUES
  ('00000000-0000-0000-0000-0000000000f1', 'f1000000-0000-0000-0000-000000000001', 'expense', 10, 'compra', '2026-11-25');
SELECT pg_temp.eq(public.account_balance_anchor('f1000000-0000-0000-0000-000000000001'), '2026-10-31'::date,
  'anchor: an ordinary movement does not move it');
INSERT INTO public.transactions (user_id, account_id, type, amount, description, date, is_balance_adjustment) VALUES
  ('00000000-0000-0000-0000-0000000000f1', 'f1000000-0000-0000-0000-000000000001', 'income', 5, 'ajuste', '2026-11-20', true);
SELECT pg_temp.eq(public.account_balance_anchor('f1000000-0000-0000-0000-000000000001'), '2026-11-20'::date,
  'anchor: a later balance adjustment moves it to the adjustment date');
INSERT INTO public.transactions (user_id, account_id, type, amount, description, date, is_balance_adjustment) VALUES
  ('00000000-0000-0000-0000-0000000000f1', 'f1000000-0000-0000-0000-000000000002', 'income', 5, 'ajuste viejo', '2026-10-01', true);
SELECT pg_temp.eq(public.account_balance_anchor('f1000000-0000-0000-0000-000000000002'), '2026-11-04'::date,
  'anchor: an adjustment older than the creation date does not pull it back');
SELECT pg_temp.eq(public.account_balance_anchor('f1000000-0000-0000-0000-0000000000ff'), NULL::date,
  'anchor: unknown account -> NULL');

ROLLBACK;
