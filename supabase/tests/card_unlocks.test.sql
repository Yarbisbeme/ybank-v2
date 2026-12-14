-- Card finishes earned by achievements and the month's savings (migration 20261214100000). Run
-- against a LOCAL database only; rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

-- The earned keys, sorted, as one text ("" when nothing is earned).
CREATE FUNCTION pg_temp.earned() RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(k, ' ' ORDER BY k), '')
  FROM jsonb_object_keys(public.refresh_card_unlocks()->'unlocked') k
$$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000c1', 'c1@test.local'),
  ('00000000-0000-0000-0000-0000000000c2', 'c2@test.local');
INSERT INTO public.profiles (id) VALUES
  ('00000000-0000-0000-0000-0000000000c1'), ('00000000-0000-0000-0000-0000000000c2')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance) VALUES
  ('c1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1', 'Nómina', 'savings', 'DOP', 0, 0),
  ('c1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c1', 'Dólares', 'savings', 'USD', 0, 0);
UPDATE public.profiles SET primary_account_id = 'c1000000-0000-0000-0000-000000000001', currency_preference = 'DOP'
WHERE id = '00000000-0000-0000-0000-0000000000c1';

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

SELECT pg_temp.eq(pg_temp.earned(), '', 'U1 a new person has earned nothing');
SELECT pg_temp.eq((public.refresh_card_unlocks()->'progress'->>'goal_set')::boolean, false, 'U1 with no goal, the goal is not set');

-- The column is written only by refresh_card_unlocks().
DO $$
DECLARE v_err text;
BEGIN
  BEGIN
    UPDATE public.profiles SET card_unlocks = '{"holo":"2026-01-01T00:00:00Z"}' WHERE id = auth.uid();
    v_err := 'accepted';
  EXCEPTION WHEN insufficient_privilege THEN v_err := 'refused';
  END;
  PERFORM pg_temp.eq(v_err, 'refused', 'U2 a person cannot award themselves a finish');
END $$;
SELECT pg_temp.eq(pg_temp.earned(), '', 'U2 still nothing earned');
-- Other profile fields still save.
UPDATE public.profiles SET monthly_savings_goal = 10000 WHERE id = auth.uid();
SELECT pg_temp.eq((SELECT monthly_savings_goal FROM public.profiles WHERE id = auth.uid()), 10000::numeric, 'U2 the goal still saves');

-- month_savings: income minus spending; own transfers and adjustments are neither.
SELECT public.save_transaction(jsonb_build_object('type', 'income', 'account_id', 'c1000000-0000-0000-0000-000000000001',
  'amount', 30000, 'description', 'Sueldo', 'date', to_char(date_trunc('month', public.today_rd()) - interval '1 month', 'YYYY-MM-DD'))) IS NOT NULL;
SELECT public.save_transaction(jsonb_build_object('type', 'expense', 'account_id', 'c1000000-0000-0000-0000-000000000001',
  'amount', 25000, 'description', 'Súper', 'date', to_char(date_trunc('month', public.today_rd()) - interval '1 month' + interval '2 days', 'YYYY-MM-DD'))) IS NOT NULL;
SELECT public.set_account_balance('c1000000-0000-0000-0000-000000000001', 999999) IS NOT NULL;

SELECT pg_temp.eq(
  (SELECT saved FROM public.month_savings((date_trunc('month', public.today_rd()) - interval '1 month')::date)),
  5000::numeric, 'S1 last month saved 30,000 - 25,000 (the adjustment does not count)');
SELECT pg_temp.eq((SELECT goal FROM public.month_savings()), 10000::numeric, 'S1 the goal comes with it');
SELECT pg_temp.eq((SELECT saved FROM public.month_savings()), 0::numeric, 'S2 an empty month saved 0');

-- Holographic: a closed month that reached the goal.
SELECT pg_temp.eq(pg_temp.earned(), '', 'U3 5,000 of 10,000 does not earn holographic');
UPDATE public.profiles SET monthly_savings_goal = 5000 WHERE id = auth.uid();
SELECT pg_temp.eq(pg_temp.earned(), 'holo', 'U4 reaching the goal in a closed month earns holographic');
UPDATE public.profiles SET monthly_savings_goal = 50000 WHERE id = auth.uid();
SELECT pg_temp.eq(pg_temp.earned(), 'holo', 'U5 raising the goal later does not take it back');

-- The current month does not count until it closes.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c2","role":"authenticated"}', true);
SELECT pg_temp.eq(pg_temp.earned(), '', 'U6 another person sees nothing of mine');
SELECT pg_temp.eq((SELECT count(*) FROM public.month_savings() WHERE income > 0), 0::bigint, 'U6 nor my income');

-- Metal: the four steps done for real; a tick by hand does not count.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}', true);
SELECT public.set_getting_started_mark('emails', true) IS NOT NULL;
SELECT public.set_getting_started_mark('statement', true) IS NOT NULL;
SELECT public.set_getting_started_mark('style', true) IS NOT NULL;
SELECT pg_temp.eq((public.refresh_card_unlocks()->'progress'->>'steps')::int, 1, 'U7 one step done for real (a movement); ticks do not count');
SELECT pg_temp.eq(pg_temp.earned(), 'holo', 'U7 metal not earned yet');

RESET ROLE;
INSERT INTO public.inbound_emails (user_id, dedupe_key, status, bank_id, template_id)
VALUES ('00000000-0000-0000-0000-0000000000c1', 'c1-bank-1', 'needs_review', 'demo', 'purchase');
INSERT INTO public.statement_imports (user_id, account_id, source_format, period_start, period_end, currency, status)
VALUES ('00000000-0000-0000-0000-0000000000c1', 'c1000000-0000-0000-0000-000000000001', 'pdf', '2026-11-01', '2026-11-30', 'DOP', 'applied');
SET LOCAL ROLE authenticated;
UPDATE public.accounts SET card_finish = 'holo' WHERE id = 'c1000000-0000-0000-0000-000000000001';
SELECT pg_temp.eq(pg_temp.earned(), 'holo metal', 'U8 the four steps done for real earn metal');

-- Free colour: 20 movements by email and nothing left in "Por revisar".
-- As the ingestion does: it marks the origin for the movements it records.
SELECT set_config('ybank.origin', 'email_auto', true);
SELECT count(public.save_transaction(jsonb_build_object('type', 'expense', 'account_id', 'c1000000-0000-0000-0000-000000000001',
  'amount', 10, 'description', 'Correo ' || g))) FROM generate_series(1, 20) g;
SELECT set_config('ybank.origin', '', true);
SELECT pg_temp.eq((SELECT count(*) FROM public.transactions WHERE origin = 'email_auto'), 20::bigint, 'setup: 20 movements by email');
SELECT pg_temp.eq((public.refresh_card_unlocks()->'progress'->>'pending_review')::int, 1, 'U9 one email still waits');
SELECT pg_temp.eq(pg_temp.earned(), 'holo metal', 'U9 free colour waits for an empty review list');
RESET ROLE;
UPDATE public.inbound_emails SET status = 'dismissed' WHERE dedupe_key = 'c1-bank-1';
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(pg_temp.earned(), 'free_color holo metal', 'U10 an empty review list after 20 email movements earns free colour');

ROLLBACK;
