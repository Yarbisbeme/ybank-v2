-- Tests for the card statement cycle (T2, docs/arquitectura/09). Run against a LOCAL database only:
--   docker exec -i supabase_db_ybank-v2 psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/card_statement_cycle.test.sql
-- Everything runs inside a transaction that is rolled back. Fictitious data, fixed dates.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

CREATE FUNCTION pg_temp.cycle(card uuid, today date) RETURNS text LANGUAGE sql AS $$
  SELECT format('cut=%s due=%s days=%s st=%s/%s(%s) paid=%s/%s pend=%s/%s min=%s/%s minpend=%s/%s',
    last_cutoff, due_date, days_to_due, statement_balance_primary, statement_balance_secondary, statement_source,
    paid_primary, paid_secondary, pending_primary, pending_secondary,
    minimum_payment_primary, minimum_payment_secondary, minimum_pending_primary, minimum_pending_secondary)
  FROM public.credit_card_cycle(card, today)
$$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'a@test.local'),
  ('00000000-0000-0000-0000-0000000000b2', 'b@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance) VALUES
  ('ec000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'Ahorros', 'savings', 'DOP', 100000, 100000),
  ('ec000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a1', 'Dólares', 'savings', 'USD', 1000, 1000);

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

-- Dual card: cutoff on the 5th, due on the 25th. Starts owing RD$ 2,000 and US$ 30.
CREATE TEMP TABLE card AS SELECT public.create_credit_card(
  '{"name":"Visa","currency":"DOP","credit_limit":50000,"available":46200,"dual":true,"debt_secondary":30,"usd_rate":60,"cutoff_day":5,"payoff_day":25}') AS id;
CREATE TEMP TABLE usd AS SELECT id FROM public.accounts WHERE linked_card_id = (SELECT id FROM card);
-- The card already existed before these cutoffs (20261209700000: a card added after a cutoff has an
-- unknown statement for it). Fixed so the test does not depend on the day it runs.
RESET ROLE;
UPDATE public.accounts SET history_from = '2026-09-01' WHERE id = (SELECT id FROM card);
SET LOCAL ROLE authenticated;

-- Before the November cutoff (Nov 5): a purchase of 1,000 and US$ 20.
SELECT public.save_transaction(jsonb_build_object('type','expense','account_id',(SELECT id FROM card),'amount',1000,'date','2026-11-03')) IS NOT NULL;
SELECT public.save_transaction(jsonb_build_object('type','expense','account_id',(SELECT id FROM usd),'amount',20,'date','2026-11-04')) IS NOT NULL;
-- After the cutoff: a new purchase (next statement) and payments.
SELECT public.save_transaction(jsonb_build_object('type','expense','account_id',(SELECT id FROM card),'amount',500,'date','2026-11-10')) IS NOT NULL;
SELECT public.save_transaction(jsonb_build_object('type','transfer','account_id','ec000000-0000-0000-0000-000000000001',
  'transfer_to_account_id',(SELECT id FROM card),'amount',1800,'date','2026-11-12')) IS NOT NULL;
SELECT public.save_transaction(jsonb_build_object('type','transfer','account_id','ec000000-0000-0000-0000-000000000002',
  'transfer_to_account_id',(SELECT id FROM usd),'amount',50,'date','2026-11-15')) IS NOT NULL;

-- On Nov 20: statement = what was owed on Nov 5 (2,000 + 1,000 / 30 + 20).
SELECT pg_temp.eq(pg_temp.cycle((SELECT id FROM card), '2026-11-20'),
  'cut=2026-11-05 due=2026-11-25 days=5 st=3000/50(computed) paid=1800/50 pend=1200/0 min=/ minpend=/',
  'cycle: statement balance from history, payments since the cutoff, left to pay per currency');
SELECT pg_temp.eq(pg_temp.cycle((SELECT id FROM usd), '2026-11-20'),
  'cut=2026-11-05 due=2026-11-25 days=5 st=3000/50(computed) paid=1800/50 pend=1200/0 min=/ minpend=/',
  'same cycle from the dollar side');

-- The purchase after the cutoff is not part of this statement but is part of the debt.
SELECT pg_temp.eq((SELECT debt_primary FROM public.credit_card_summary((SELECT id FROM card), 60)), 1700::numeric, 'debt now = 3,000 + 500 - 1,800');

-- Minimum payment from the statement (only the bank knows it). The cutoff is explicit: left out, it is
-- the card's last cutoff as of the real today, which moves on while the dates here are fixed.
SELECT public.record_card_statement(jsonb_build_object('card_id',(SELECT id FROM usd),'cutoff_date','2026-11-05','minimum_payment_primary',2500,'minimum_payment_secondary',10)) IS NOT NULL;
SELECT pg_temp.eq(pg_temp.cycle((SELECT id FROM card), '2026-11-20'),
  'cut=2026-11-05 due=2026-11-25 days=5 st=3000/50(computed) paid=1800/50 pend=1200/0 min=2500/10 minpend=700/0',
  'minimum payment recorded for the last cutoff (either side); left of the minimum');

-- The bank's statement balance wins over the computed one (e.g. interest charged at the cutoff).
SELECT public.record_card_statement(jsonb_build_object('card_id',(SELECT id FROM card),'cutoff_date','2026-11-05','statement_balance_primary',3150)) IS NOT NULL;
SELECT pg_temp.eq(pg_temp.cycle((SELECT id FROM card), '2026-11-20'),
  'cut=2026-11-05 due=2026-11-25 days=5 st=3150/50(bank) paid=1800/50 pend=1350/0 min=2500/10 minpend=700/0',
  'bank figure overrides the computed statement balance; earlier fields kept');

-- Before the cutoff day the previous cycle is the current one.
SELECT pg_temp.eq((SELECT last_cutoff || ' ' || due_date FROM public.credit_card_cycle((SELECT id FROM card), '2026-11-03')), '2026-10-05 2026-10-25', 'before the 5th: October''s cycle');
-- Due day before the cutoff day: due falls in the next month.
UPDATE public.accounts SET payoff_day = 2 WHERE id = (SELECT id FROM card);
SELECT pg_temp.eq((SELECT due_date FROM public.credit_card_cycle((SELECT id FROM card), '2026-11-20')), '2026-12-02'::date, 'due day earlier than cutoff day -> next month');
-- Short months: cutoff on the 31st in February.
UPDATE public.accounts SET cutoff_day = 31 WHERE id = (SELECT id FROM card);
SELECT pg_temp.eq((SELECT last_cutoff FROM public.credit_card_cycle((SELECT id FROM card), '2027-03-10')), '2027-02-28'::date, 'cutoff day 31 -> last day of February');
-- No cutoff day: no cycle, still a row.
UPDATE public.accounts SET cutoff_day = NULL WHERE id = (SELECT id FROM card);
SELECT pg_temp.eq((SELECT last_cutoff FROM public.credit_card_cycle((SELECT id FROM card), '2026-11-20')), NULL::date, 'no cutoff day -> no cycle');
RESET ROLE;

-- Another user sees nothing and cannot record statements on this card.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq((SELECT count(*) FROM public.credit_card_cycle((SELECT id FROM card), '2026-11-20')), 0::bigint, 'another user''s cycle is not visible');
SELECT pg_temp.eq((SELECT count(*) FROM public.card_statements), 0::bigint, 'another user''s statements are not visible');
DO $$
BEGIN
  PERFORM public.record_card_statement(jsonb_build_object('card_id', (SELECT id FROM card), 'cutoff_date', '2026-11-05', 'minimum_payment_primary', 1));
  RAISE EXCEPTION 'FAIL recorded a statement on another user''s card';
EXCEPTION WHEN no_data_found THEN RAISE NOTICE 'ok  cannot record statements on another user''s card';
END $$;
RESET ROLE;

ROLLBACK;
