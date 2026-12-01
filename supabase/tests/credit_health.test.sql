-- Credit health on Inicio (20261201280000_credit_health.sql). Scenarios H1-H6 in doc 09.
-- Dates are relative to today in RD so the test passes any day. Run against a LOCAL database.
-- Rolled back. Fictitious users and cards.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.eq(anyelement, anyelement, text) TO authenticated;

-- A known market rate: 60 DOP per USD (no institution -> no spread).
DELETE FROM public.market_rates;
SELECT public.store_market_rate(60, 'manual');

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000f7', 'f7@test.local'),
  ('00000000-0000-0000-0000-0000000000f8', 'f8@test.local');
-- User f7: a DOP card (cutoff today), a USD card (cutoff in 5 days), one card without a limit and
-- without a cutoff day. Balances are debts (negative).
INSERT INTO public.accounts (id, user_id, name, type, currency, credit_limit, initial_balance, current_balance, cutoff_day, payoff_day) VALUES
  ('f7000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000f7', 'Visa pesos', 'credit_card', 'DOP', 50000, -10000, -10000,
   extract(day from public.today_rd())::int, 20),
  ('f7000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000f7', 'Visa dólares', 'credit_card', 'USD', 1000, -200, -200,
   extract(day from public.today_rd() + 5)::int, 20),
  ('f7000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000f7', 'Sin límite', 'credit_card', 'DOP', NULL, -50, -50, NULL, NULL);
-- User f8: a DOP card without a cutoff day, and one with a cutoff tomorrow but no debt.
INSERT INTO public.accounts (id, user_id, name, type, currency, credit_limit, initial_balance, current_balance, cutoff_day, payoff_day) VALUES
  ('f8000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000f8', 'Mastercard', 'credit_card', 'DOP', 20000, -5000, -5000, NULL, NULL),
  ('f8000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000f8', 'Sin deuda', 'credit_card', 'DOP', 10000, 0, 0,
   extract(day from public.today_rd() + 1)::int, 20);

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f7","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE h record;
BEGIN
  -- H1. In pesos: the USD card converted at 60. Limit 50,000 + 60,000; used 10,000 + 12,000.
  SELECT * INTO h FROM public.credit_health('DOP');
  PERFORM pg_temp.eq(h.total_limit, 110000.00::numeric, 'H1 total limit in pesos');
  PERFORM pg_temp.eq(h.total_used, 22000.00::numeric, 'H1 total used in pesos');
  PERFORM pg_temp.eq(h.used_percent, 20.0::numeric, 'H1 used %');
  PERFORM pg_temp.eq(h.cards_counted, 2, 'H1 two cards with a limit');
  -- H2. A card without a limit has no "used" share: counted apart, never in the meter.
  PERFORM pg_temp.eq(h.cards_without_limit, 1, 'H2 card without a limit set apart');
  -- H3. A cutoff that falls today is today (0 days), not next month.
  PERFORM pg_temp.eq(h.next_cutoff, public.today_rd(), 'H3 cutoff today');
  PERFORM pg_temp.eq(h.days_to_cutoff, 0, 'H3 zero days');
  PERFORM pg_temp.eq(h.next_cutoff_account_id, 'f7000000-0000-0000-0000-000000000001'::uuid, 'H3 which card');
  PERFORM pg_temp.eq(h.rate_missing, false, 'H1 a rate was available');

  -- H4. In dollars: the DOP card converted at 1/60.
  SELECT * INTO h FROM public.credit_health('USD');
  PERFORM pg_temp.eq(round(h.total_limit), round(50000 / 60.0 + 1000), 'H4 total limit in dollars');
END $$;
RESET ROLE;

-- H5. Without any rate, totals mixing currencies are not invented; the cutoff still is known.
DELETE FROM public.market_rates;
SET LOCAL ROLE authenticated;
DO $$
DECLARE h record;
BEGIN
  SELECT * INTO h FROM public.credit_health('DOP');
  PERFORM pg_temp.eq(h.rate_missing, true, 'H5 rate missing');
  PERFORM pg_temp.eq(h.total_limit, NULL::numeric, 'H5 no made-up total');
  PERFORM pg_temp.eq(h.used_percent, NULL::numeric, 'H5 no made-up percent');
  PERFORM pg_temp.eq(h.days_to_cutoff, 0, 'H5 cutoff still known');
END $$;
RESET ROLE;

-- H6. Another user sees only their cards; without a cutoff day none is invented.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f8","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE h record;
BEGIN
  SELECT * INTO h FROM public.credit_health('DOP');
  PERFORM pg_temp.eq(h.total_limit, 30000.00::numeric, 'H6 only their cards');
  PERFORM pg_temp.eq(round(h.used_percent), 17::numeric, 'H6 their %');
  -- H7. A card that owes nothing has no cutoff to announce, even tomorrow.
  PERFORM pg_temp.eq(h.next_cutoff, NULL::date, 'H6/H7 no invented cutoff, none from a card without debt');
  PERFORM pg_temp.eq(h.days_to_cutoff, NULL::integer, 'H6 no days either');
END $$;
RESET ROLE;

ROLLBACK;
