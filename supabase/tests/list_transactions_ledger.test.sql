-- list_transactions inside an account groups like its month ledger (migration 20261208300000):
-- the rows of each type filter add up to account_month_metrics. Run against a LOCAL database
-- only; rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

-- Sum of the listed rows of one filter in November 2026, optionally only one shown direction.
CREATE FUNCTION pg_temp.listed_sum(p_account uuid, p_type public.transaction_type, p_shown text DEFAULT NULL) RETURNS numeric LANGUAGE sql AS $$
  SELECT coalesce(sum((e->>'amount')::numeric), 0)
  FROM jsonb_array_elements(public.list_transactions(p_account_id => p_account, p_type => p_type,
         p_start_date => '2026-11-01', p_end_date => '2026-11-30', p_limit => 100)->'transactions') e
  WHERE p_shown IS NULL OR e->>'type' = p_shown
$$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000b8', 'ledger@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, credit_limit, initial_balance, current_balance) VALUES
  ('b8000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000b8', 'Ahorro', 'savings', 'DOP', NULL, 10000, 10000),
  ('b8000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000b8', 'Otra', 'savings', 'DOP', NULL, 10000, 10000),
  ('b8000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000b8', 'Tarjeta', 'credit_card', 'DOP', 20000, -5000, -5000);

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b8","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

-- November: income, spending, transfers both ways, a card payment, an adjustment; October: one income.
SELECT public.save_transaction(jsonb_build_object('type','income','account_id','b8000000-0000-0000-0000-000000000001','amount',1000,'description','Pago','date','2026-11-05')) IS NOT NULL;
SELECT public.save_transaction(jsonb_build_object('type','expense','account_id','b8000000-0000-0000-0000-000000000001','amount',300,'description','Super','date','2026-11-06')) IS NOT NULL;
SELECT public.save_transaction(jsonb_build_object('type','transfer','account_id','b8000000-0000-0000-0000-000000000001','transfer_to_account_id','b8000000-0000-0000-0000-000000000002','amount',200,'description','A Otra','date','2026-11-07')) IS NOT NULL;
SELECT public.save_transaction(jsonb_build_object('type','transfer','account_id','b8000000-0000-0000-0000-000000000002','transfer_to_account_id','b8000000-0000-0000-0000-000000000001','amount',150,'description','De Otra','date','2026-11-08')) IS NOT NULL;
SELECT public.save_transaction(jsonb_build_object('type','transfer','account_id','b8000000-0000-0000-0000-000000000001','transfer_to_account_id','b8000000-0000-0000-0000-000000000003','amount',100,'description','Pago tarjeta','date','2026-11-09')) IS NOT NULL;
SELECT public.save_transaction(jsonb_build_object('type','income','account_id','b8000000-0000-0000-0000-000000000001','amount',999,'description','Octubre','date','2026-10-30')) IS NOT NULL;
SELECT public.set_account_balance('b8000000-0000-0000-0000-000000000001', 20000) IS NOT NULL;
UPDATE public.transactions SET date = '2026-11-10' WHERE is_balance_adjustment AND account_id = 'b8000000-0000-0000-0000-000000000001';

DO $$
DECLARE
  a uuid := 'b8000000-0000-0000-0000-000000000001';
  m record;
BEGIN
  SELECT * INTO m FROM public.account_month_metrics(a, '2026-11-01');

  PERFORM pg_temp.eq(pg_temp.listed_sum(a, 'income'), m.month_income, 'LL1 income rows add up to the ledger''s income');
  PERFORM pg_temp.eq(pg_temp.listed_sum(a, 'expense'), m.month_spend, 'LL2 spending rows add up to the ledger''s spending');
  PERFORM pg_temp.eq(pg_temp.listed_sum(a, 'transfer', 'income'), m.month_inflow - m.month_income, 'LL3 transfers in add up to inflow minus income');
  PERFORM pg_temp.eq(pg_temp.listed_sum(a, 'transfer', 'expense'), m.month_outflow - m.month_spend, 'LL3 transfers out (card payment and tax included) add up to outflow minus spending');

  PERFORM pg_temp.eq((public.list_transactions(p_account_id => a, p_type => 'transfer', p_start_date => '2026-11-01', p_end_date => '2026-11-30')->>'total')::int, 3,
    'LL4 transfers either way and the card payment');
  PERFORM pg_temp.eq((public.list_transactions(p_account_id => a, p_type => 'income', p_start_date => '2026-11-01', p_end_date => '2026-11-30')->>'total')::int, 1,
    'LL5 a balance adjustment is not income');
  PERFORM pg_temp.eq((public.list_transactions(p_account_id => a, p_start_date => '2026-11-01', p_end_date => '2026-11-30')->>'total')::int, 6,
    'LL6 with no type filter the adjustment is still listed');
  PERFORM pg_temp.eq((public.list_transactions(p_type => 'income', p_start_date => '2026-11-01', p_end_date => '2026-11-30')->>'total')::int, 2,
    'LL7 without an account, the movement''s own type as before (adjustment included)');
END $$;

ROLLBACK;
