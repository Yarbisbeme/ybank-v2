-- Tests for dual-currency credit cards (T1, docs/arquitectura/09). Run against a LOCAL database only:
--   docker exec -i supabase_db_ybank-v2 psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/dual_currency_cards.test.sql
-- Everything runs inside a transaction that is rolled back.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

CREATE FUNCTION pg_temp.summary(card uuid, rate numeric DEFAULT 60) RETURNS text LANGUAGE sql AS $$
  SELECT format('limit=%s debt=%s/%s favor=%s/%s available=%s used=%s%%',
                credit_limit, debt_primary, debt_secondary, favor_primary, favor_secondary, available, used_percent)
  FROM public.credit_card_summary(card, rate)
$$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'a@test.local'),
  ('00000000-0000-0000-0000-0000000000b2', 'b@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance) VALUES
  ('dc000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'Ahorros', 'savings', 'DOP', 100000, 100000),
  ('dc000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a1', 'Dólares', 'savings', 'USD', 1000, 1000),
  ('dc000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000a1', 'Billetera', 'cash', 'DOP', 5000, 5000);

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

-- ---------------------------------------------------------------- C2: create a dual card
-- Limit 20,000 DOP; the bank shows 14,000 available and US$ 50 owed; rate 60.
-- DOP debt = 20000 - 14000 - 50*60 = 3000.
CREATE TEMP TABLE card AS SELECT public.create_credit_card(
  '{"name":"Clásica","currency":"DOP","credit_limit":20000,"available":14000,"dual":true,"debt_secondary":50,"usd_rate":60,"cutoff_day":5,"payoff_day":25,"network":"Visa"}') AS id;
CREATE TEMP TABLE usd AS SELECT id FROM public.accounts WHERE linked_card_id = (SELECT id FROM card);

SELECT pg_temp.eq((SELECT count(*) FROM usd), 1::bigint, 'dual card creates the USD side, linked');
SELECT pg_temp.eq((SELECT current_balance FROM public.accounts WHERE id = (SELECT id FROM card)), -3000::numeric, 'DOP side: debt derived from what the bank shows');
SELECT pg_temp.eq((SELECT current_balance || ' ' || coalesce(credit_limit::text, 'no-limit') FROM public.accounts WHERE id = (SELECT id FROM usd)), '-50 no-limit', 'USD side: owes 50, no own limit (shared)');
SELECT pg_temp.eq(pg_temp.summary((SELECT id FROM card)), 'limit=20000 debt=3000/50 favor=0/0 available=14000 used=30.0%', 'summary: one limit, two debts, available');
SELECT pg_temp.eq(pg_temp.summary((SELECT id FROM usd)), 'limit=20000 debt=3000/50 favor=0/0 available=14000 used=30.0%', 'summary from either side of the card');

-- ---------------------------------------------------------------- G1 / G2: spending
SELECT public.save_transaction(jsonb_build_object('type','expense','account_id',(SELECT id FROM card),'amount',1000,'description','super','date','2026-11-28')) IS NOT NULL;
SELECT public.save_transaction(jsonb_build_object('type','expense','account_id',(SELECT id FROM usd),'amount',20,'description','Amazon','date','2026-11-28')) IS NOT NULL;
SELECT pg_temp.eq(pg_temp.summary((SELECT id FROM card)), 'limit=20000 debt=4000/70 favor=0/0 available=11800 used=41.0%', 'purchases in pesos and dollars both use the shared limit');

-- ---------------------------------------------------------------- P3: pay the USD side from pesos
-- Pays US$ 70 with 4,200 DOP at 60; card payments are taxed (0.20 %), the USD debt is settled.
DO $$
DECLARE v uuid := public.save_transaction(jsonb_build_object('type','transfer','account_id','dc000000-0000-0000-0000-000000000001',
  'transfer_to_account_id',(SELECT id FROM usd),'amount',4200,'target_amount',70,'exchange_rate',60,'date','2026-11-28'));
BEGIN
  PERFORM pg_temp.eq((SELECT transfer_kind FROM public.transactions WHERE id = v), 'own_credit_card_payment', 'paying the USD side is a card payment');
  PERFORM pg_temp.eq((SELECT amount FROM public.transactions WHERE id = v), 4208.40::numeric, 'card payment taxed 0.20 % in pesos');
  PERFORM pg_temp.eq(pg_temp.summary((SELECT id FROM card)), 'limit=20000 debt=4000/0 favor=0/0 available=16000 used=20.0%', 'USD debt settled: available goes back up');
END $$;

-- ---------------------------------------------------------------- P7: overpayment = credit in favour, not spendable
SELECT public.save_transaction(jsonb_build_object('type','transfer','account_id','dc000000-0000-0000-0000-000000000002',
  'transfer_to_account_id',(SELECT id FROM usd),'amount',10,'date','2026-11-28')) IS NOT NULL;
SELECT pg_temp.eq(pg_temp.summary((SELECT id FROM card)), 'limit=20000 debt=4000/0 favor=0/10 available=16000 used=20.0%',
  'overpaid US$10: shown as credit in favour, available unchanged');

-- ---------------------------------------------------------------- edit with what the bank shows
SELECT public.set_card_balances((SELECT id FROM card), 15000, 25, 60);
SELECT pg_temp.eq(pg_temp.summary((SELECT id FROM card)), 'limit=20000 debt=3500/25 favor=0/0 available=15000 used=25.0%', 'set_card_balances: available + USD debt as the bank shows');
SELECT pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE abs(difference) > 0.005), 0::bigint, 'edits recorded as adjustments: history still matches');
SELECT public.set_card_balances((SELECT id FROM card), 15600, NULL, 60);
SELECT pg_temp.eq(pg_temp.summary((SELECT id FROM card)), 'limit=20000 debt=2900/25 favor=0/0 available=15600 used=22.0%', 'without a new USD debt the current one is kept');
DO $$
BEGIN
  PERFORM public.set_account_available((SELECT id FROM card), 100);
  RAISE EXCEPTION 'FAIL single-balance edit accepted on a dual card';
EXCEPTION WHEN check_violation THEN RAISE NOTICE 'ok  single-balance edit refused on a dual card (would ignore the USD side)';
END $$;

-- ---------------------------------------------------------------- C4: link two existing cards
INSERT INTO public.accounts (id, user_id, name, type, currency, credit_limit, initial_balance, current_balance) VALUES
  ('dd000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'Tarjeta RD', 'credit_card', 'DOP', 30000, -25000, -25000),
  ('dd000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a1', 'Tarjeta US', 'credit_card', 'USD', 500, 0, 0);
SELECT public.link_credit_cards('dd000000-0000-0000-0000-000000000001', 'dd000000-0000-0000-0000-000000000002');
SELECT pg_temp.eq((SELECT credit_limit FROM public.accounts WHERE id = 'dd000000-0000-0000-0000-000000000002'), NULL::numeric, 'linking drops the secondary''s own limit (shared)');
SELECT pg_temp.eq(pg_temp.summary('dd000000-0000-0000-0000-000000000002'), 'limit=30000 debt=25000/0 favor=0/0 available=5000 used=83.3%', 'linked: one card, one limit');

-- ---------------------------------------------------------------- rules
DO $$
BEGIN
  INSERT INTO public.accounts (user_id, name, type, currency, linked_card_id) VALUES
    ('00000000-0000-0000-0000-0000000000a1', 'x', 'credit_card', 'DOP', 'dd000000-0000-0000-0000-000000000001');
  RAISE EXCEPTION 'FAIL same-currency link accepted';
EXCEPTION WHEN check_violation THEN RAISE NOTICE 'ok  linked cards must use different currencies';
END $$;
DO $$
BEGIN
  INSERT INTO public.accounts (user_id, name, type, currency, linked_card_id) VALUES
    ('00000000-0000-0000-0000-0000000000a1', 'x', 'savings', 'USD', 'dd000000-0000-0000-0000-000000000001');
  RAISE EXCEPTION 'FAIL savings account linked';
EXCEPTION WHEN check_violation THEN RAISE NOTICE 'ok  only credit cards can be linked';
END $$;
DO $$
BEGIN
  PERFORM public.link_credit_cards('dd000000-0000-0000-0000-000000000002', (SELECT id FROM usd));
  RAISE EXCEPTION 'FAIL chained link accepted';
EXCEPTION WHEN check_violation OR unique_violation THEN RAISE NOTICE 'ok  no chains: a secondary cannot be a primary';
END $$;
DO $$
BEGIN
  PERFORM public.create_credit_card('{"name":"Sin límite","currency":"DOP"}');
  RAISE EXCEPTION 'FAIL card without limit created';
EXCEPTION WHEN check_violation THEN RAISE NOTICE 'ok  a new card needs a limit';
END $$;

-- ---------------------------------------------------------------- C5: archive the card
UPDATE public.accounts SET is_active = false WHERE id = (SELECT id FROM card);
SELECT pg_temp.eq((SELECT is_active FROM public.accounts WHERE id = (SELECT id FROM usd)), false, 'archiving the card archives both currencies');
RESET ROLE;

-- Another user's card cannot be used as a primary.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  INSERT INTO public.accounts (user_id, name, type, currency, linked_card_id) VALUES
    ('00000000-0000-0000-0000-0000000000b2', 'x', 'credit_card', 'USD', 'dd000000-0000-0000-0000-000000000001');
  RAISE EXCEPTION 'FAIL linked to another user''s card';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  cannot link to another user''s card';
END $$;
SELECT pg_temp.eq((SELECT count(*) FROM public.credit_card_summary('dd000000-0000-0000-0000-000000000001', 60)), 0::bigint, 'another user''s card summary is not visible');
RESET ROLE;

ROLLBACK;
