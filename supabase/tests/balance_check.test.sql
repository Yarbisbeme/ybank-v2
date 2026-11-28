-- Tests for account_balance_check(). Run against a LOCAL database only:
--   docker exec -i supabase_db_ybank-v2 psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/balance_check.test.sql
-- Everything runs inside a transaction that is rolled back.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'a@test.local'),
  ('00000000-0000-0000-0000-0000000000b2', 'b@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, credit_limit, initial_balance, current_balance) VALUES
  ('cb000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'Main', 'checking', 'DOP', NULL, 10000, 10000),
  ('cb000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a1', 'Savings', 'savings', 'DOP', NULL, 0, 0),
  ('cb000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000a1', 'Card', 'credit_card', 'DOP', 5000, 0, 0),
  ('cb000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-0000000000b2', 'B', 'checking', 'DOP', NULL, 0, 0);

-- Ordinary history through the triggers: everything must add up.
INSERT INTO public.transactions (user_id, account_id, transfer_to_account_id, type, amount, target_amount, description, date) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'cb000000-0000-0000-0000-000000000001', NULL, 'expense', 500, NULL, 'super', '2026-11-10'),
  ('00000000-0000-0000-0000-0000000000a1', 'cb000000-0000-0000-0000-000000000001', NULL, 'income', 3000, NULL, 'pago', '2026-11-15'),
  ('00000000-0000-0000-0000-0000000000a1', 'cb000000-0000-0000-0000-000000000001', 'cb000000-0000-0000-0000-000000000002', 'transfer', 1000, 1000, 'ahorro', '2026-11-20'),
  ('00000000-0000-0000-0000-0000000000a1', 'cb000000-0000-0000-0000-000000000001', 'cb000000-0000-0000-0000-000000000003', 'payment', 2000, 2000, 'pago tarjeta', '2026-11-21');

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

SELECT pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint, 'consistent history -> no differences');
SELECT pg_temp.eq((SELECT computed_balance FROM public.account_balance_check('cb000000-0000-0000-0000-000000000001')), 9496::numeric, 'Main: 10000 - 500 + 3000 - 1000 - 2004 (card payment taxed)');
SELECT pg_temp.eq((SELECT computed_balance FROM public.account_balance_check('cb000000-0000-0000-0000-000000000002')), 1000::numeric, 'Savings: received own transfer');
SELECT pg_temp.eq((SELECT computed_balance FROM public.account_balance_check('cb000000-0000-0000-0000-000000000003')), 2000::numeric, 'Card: received payment (pre-tax)');
SELECT pg_temp.eq((SELECT movements FROM public.account_balance_check('cb000000-0000-0000-0000-000000000001')), 4, 'Main: 4 movements');
SELECT pg_temp.eq((SELECT count(*) FROM public.account_balance_check()), 4::bigint, 'only the caller''s accounts: 3 + default Efectivo (RLS)');
SELECT pg_temp.eq((SELECT count(*) FROM public.account_balance_check('cb000000-0000-0000-0000-000000000009')), 0::bigint, 'another user''s account is not visible');

-- An adjustment keeps the account consistent and is counted.
SELECT public.set_account_balance('cb000000-0000-0000-0000-000000000002', 1200) IS NOT NULL;
SELECT pg_temp.eq((SELECT difference FROM public.account_balance_check('cb000000-0000-0000-0000-000000000002')), 0::numeric, 'adjustment: still consistent');
SELECT pg_temp.eq((SELECT adjustments FROM public.account_balance_check('cb000000-0000-0000-0000-000000000002')), 1, 'adjustment counted');

RESET ROLE;

-- Simulate the old bugs (as postgres, bypassing the guard on purpose).
-- 1. Balance edit that only wrote initial_balance ("Prueba": initial -185, current -15).
ALTER TABLE public.accounts DISABLE TRIGGER trg_accounts_guard_balances;
UPDATE public.accounts SET initial_balance = initial_balance - 170 WHERE id = 'cb000000-0000-0000-0000-000000000003';
ALTER TABLE public.accounts ENABLE TRIGGER trg_accounts_guard_balances;
-- 2. B2: a card payment edited by the app lost its DGII item and its tax.
ALTER TABLE public.transactions DISABLE TRIGGER USER;
UPDATE public.transactions SET amount = 2000 WHERE description = 'pago tarjeta';
DELETE FROM public.transaction_items WHERE transaction_id = (SELECT id FROM public.transactions WHERE description = 'pago tarjeta');
ALTER TABLE public.transactions ENABLE TRIGGER USER;

SET LOCAL ROLE authenticated;
SELECT pg_temp.eq((SELECT difference FROM public.account_balance_check('cb000000-0000-0000-0000-000000000003')), 170::numeric, 'old balance-edit bug detected (+170 vs history)');
SELECT pg_temp.eq((SELECT difference FROM public.account_balance_check('cb000000-0000-0000-0000-000000000001')), -4::numeric, 'B2 edit detected on the source (-4: tax charged, not in history)');
SELECT pg_temp.eq((SELECT transfers_without_tax_item FROM public.account_balance_check('cb000000-0000-0000-0000-000000000001')), 1, 'B2 hint: taxed payment without DGII item');
SELECT pg_temp.eq((SELECT account_id FROM public.account_balance_check() LIMIT 1), 'cb000000-0000-0000-0000-000000000003'::uuid, 'largest difference first');
RESET ROLE;

SET LOCAL ROLE anon;
DO $$
BEGIN
  PERFORM public.account_balance_check();
  RAISE EXCEPTION 'FAIL anon could call account_balance_check';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  anon cannot call account_balance_check';
END $$;
RESET ROLE;

ROLLBACK;
