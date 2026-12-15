-- month_savings() says when it converted the other currency (migration 20261215300000). Run
-- against a LOCAL database only; rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

DELETE FROM public.market_rates;
INSERT INTO public.market_rates (rate_date, rate, source) VALUES (public.today_rd(), 60, 'manual');

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000d1', 'd1@test.local');
INSERT INTO public.profiles (id) VALUES ('00000000-0000-0000-0000-0000000000d1') ON CONFLICT (id) DO NOTHING;
INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance) VALUES
  ('d1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000d1', 'Nómina', 'savings', 'DOP', 0, 0),
  ('d1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000d1', 'Dólares', 'savings', 'USD', 0, 0);
UPDATE public.profiles SET primary_account_id = 'd1000000-0000-0000-0000-000000000001', currency_preference = 'DOP',
  monthly_savings_goal = 10000
WHERE id = '00000000-0000-0000-0000-0000000000d1';

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

SELECT pg_temp.eq((SELECT converted FROM public.month_savings()), false, 'C1 an empty month converted nothing');

SELECT public.save_transaction(jsonb_build_object('type', 'income', 'account_id', 'd1000000-0000-0000-0000-000000000001',
  'amount', 30000, 'description', 'Sueldo', 'date', to_char(public.today_rd(), 'YYYY-MM-DD'))) IS NOT NULL;
SELECT pg_temp.eq((SELECT converted FROM public.month_savings()), false, 'C2 only pesos: exact, not converted');
SELECT pg_temp.eq((SELECT saved FROM public.month_savings()), 30000::numeric, 'C2 the figure is the same as before');

SELECT public.save_transaction(jsonb_build_object('type', 'expense', 'account_id', 'd1000000-0000-0000-0000-000000000002',
  'amount', 100, 'description', 'Compra', 'date', to_char(public.today_rd(), 'YYYY-MM-DD'))) IS NOT NULL;
SELECT pg_temp.eq((SELECT converted FROM public.month_savings()), true, 'C3 dollars in the month: converted');
SELECT pg_temp.eq((SELECT saved FROM public.month_savings()), 24000::numeric, 'C3 30,000 - 100 x 60');

-- No recent rate: no figure, so nothing was converted either.
RESET ROLE;
DELETE FROM public.market_rates;
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq((SELECT saved FROM public.month_savings()), NULL::numeric, 'C4 without a rate there is no figure');
SELECT pg_temp.eq((SELECT converted FROM public.month_savings()), false, 'C4 and it does not claim a conversion');

ROLLBACK;
