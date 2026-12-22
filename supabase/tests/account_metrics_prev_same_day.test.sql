-- account_month_metrics().prev_same_day_spend (migration 20261220100000): what the account spent
-- last month up to today's day. Run against a LOCAL database only; rolled back. Fictitious data.
-- Dates follow today_rd(), so the checks hold whatever day the suite runs.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000e1', 'e1@test.local'),
  ('00000000-0000-0000-0000-0000000000e2', 'e2@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance) VALUES
  ('e1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e1', 'Ahorro', 'savings', 'DOP', 10000, 10000),
  ('e1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000e1', 'Nómina', 'checking', 'DOP', 10000, 10000),
  ('e1000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-0000000000e2', 'Otra', 'checking', 'DOP', 10000, 10000);

-- Last month: 100 on its 1st (always before "this day last month") and 50 on its last day (only
-- counted when today's day reaches it). This month: 30 today. Plus what must never count.
INSERT INTO public.transactions (user_id, account_id, transfer_to_account_id, type, amount, target_amount, description, date)
SELECT '00000000-0000-0000-0000-0000000000e1', a, t, ty::public.transaction_type, amt,
       CASE WHEN ty = 'transfer' THEN amt END, d, dt
FROM (VALUES
  ('e1000000-0000-0000-0000-000000000001'::uuid, NULL::uuid, 'expense', 100, 'primero del mes pasado',
     (date_trunc('month', public.today_rd()) - interval '1 month')::date),
  ('e1000000-0000-0000-0000-000000000001'::uuid, NULL::uuid, 'expense', 50, 'último del mes pasado',
     (date_trunc('month', public.today_rd()) - interval '1 day')::date),
  ('e1000000-0000-0000-0000-000000000001'::uuid, NULL::uuid, 'expense', 30, 'hoy', public.today_rd()),
  ('e1000000-0000-0000-0000-000000000001'::uuid, NULL::uuid, 'income', 900, 'ingreso del mes pasado',
     (date_trunc('month', public.today_rd()) - interval '1 month')::date),
  ('e1000000-0000-0000-0000-000000000001'::uuid, 'e1000000-0000-0000-0000-000000000002'::uuid, 'transfer', 400,
     'traspaso del mes pasado', (date_trunc('month', public.today_rd()) - interval '1 month')::date),
  ('e1000000-0000-0000-0000-000000000002'::uuid, NULL::uuid, 'expense', 70, 'otra cuenta',
     (date_trunc('month', public.today_rd()) - interval '1 month')::date)
) v(a, t, ty, amt, d, dt);
INSERT INTO public.transactions (user_id, account_id, type, amount, description, date)
VALUES ('00000000-0000-0000-0000-0000000000e2', 'e1000000-0000-0000-0000-000000000009', 'expense', 999, 'de otra persona',
        (date_trunc('month', public.today_rd()) - interval '1 month')::date);

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

CREATE TEMP TABLE m AS SELECT * FROM public.account_month_metrics('e1000000-0000-0000-0000-000000000001');
-- The last day of last month counts only when today's day is at least as late (e.g. today the 31st).
SELECT pg_temp.eq((SELECT prev_same_day_spend FROM m),
  100::numeric + CASE WHEN extract(day FROM public.today_rd())
                           >= extract(day FROM (date_trunc('month', public.today_rd()) - interval '1 day'))
                      THEN 50 ELSE 0 END,
  'P1 last month up to today''s day: only the account''s own expenses');
SELECT pg_temp.eq((SELECT prev_month_spend FROM m), 150::numeric, 'P2 the whole of last month is unchanged');
SELECT pg_temp.eq((SELECT month_spend FROM m), 30::numeric, 'P3 this month is unchanged');

-- A past month: there is no "today" inside it, so the figure is the whole month before it.
SELECT pg_temp.eq(
  (SELECT prev_same_day_spend FROM public.account_month_metrics('e1000000-0000-0000-0000-000000000001',
     (date_trunc('month', public.today_rd()) + interval '1 month')::date)),
  30::numeric, 'P4 a later month: the whole month before it');
SELECT pg_temp.eq(
  (SELECT prev_same_day_spend FROM public.account_month_metrics('e1000000-0000-0000-0000-000000000001',
     (date_trunc('month', public.today_rd()) - interval '1 month')::date)),
  0::numeric, 'P5 last month: nothing two months ago');

-- Someone else's account still returns no row.
SELECT pg_temp.eq((SELECT count(*) FROM public.account_month_metrics('e1000000-0000-0000-0000-000000000009')),
  0::bigint, 'P6 another user''s account -> no row');

ROLLBACK;
