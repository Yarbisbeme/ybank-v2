-- Phase 2.5 (owner's decision, 2026-11-28): close the past instead of rewriting it.
--
-- Production had 16 accounts whose stored balance did not match their history (old balance edits
-- that only wrote initial_balance, writes from the n8n era, B2 edits). The owner chose not to
-- correct each historical movement: the data is months old and the real balances have changed
-- since. Instead:
--   1. here, each mismatched account's initial_balance is shifted by exactly its difference, so
--      "initial + movements = balance" holds again. The balance the user sees does NOT change.
--   2. then the owner updates every account to today's real balance from the app, which records
--      an "Ajuste de saldo" dated today (set_account_balance / set_account_available).
-- The historical movements (0.15 % on own transfers, B2 payments without tax) stay as they are;
-- today's adjustment absorbs them.
--
-- After this, account_balance_check() returns 0 differences, so any future mismatch is a new,
-- real signal. Runs as the migration owner (bypasses RLS and the balance guard, which only blocks
-- end users). On a database without mismatches (CI, local) it changes nothing.

DO $$
DECLARE
  v_count integer;
  v_total numeric;
BEGIN
  WITH d AS (
    SELECT account_id, difference FROM public.account_balance_check() WHERE abs(difference) > 0.005
  ), u AS (
    UPDATE public.accounts a
    SET initial_balance = a.initial_balance + d.difference
    FROM d
    WHERE a.id = d.account_id
    RETURNING d.difference
  )
  SELECT count(*), coalesce(sum(difference), 0) INTO v_count, v_total FROM u;

  RAISE NOTICE 'align_initial_balances: % account(s) aligned, total shift %', v_count, v_total;

  IF EXISTS (SELECT 1 FROM public.account_balance_check() WHERE abs(difference) > 0.005) THEN
    RAISE EXCEPTION 'align_initial_balances: accounts still out of balance after aligning';
  END IF;
END $$;
