-- What is left of a card's statement: never invented on a card added after its cutoff, and refunds
-- count as paid (migration 20261209700000, doc 09 "Lo pendiente del corte", K1-K9).
-- Run against a LOCAL database only; rolled back. Fictitious data, fixed dates.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

CREATE FUNCTION pg_temp.cycle(card uuid, today date) RETURNS text LANGUAGE sql AS $$
  SELECT format('cut=%s due=%s st=%s/%s(%s) paid=%s/%s pend=%s/%s',
    last_cutoff, due_date, statement_balance_primary, statement_balance_secondary, statement_source,
    paid_primary, paid_secondary, pending_primary, pending_secondary)
  FROM public.credit_card_cycle(card, today)
$$;
GRANT EXECUTE ON FUNCTION pg_temp.cycle(uuid, date) TO authenticated;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000f1', 'card-cycle-k@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance) VALUES
  ('f0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000f1', 'Ahorros', 'savings', 'DOP', 100000, 100000);

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

-- A card added on Dec 9 owing 3,000; it cuts on the 5th and is due on the 25th.
CREATE TEMP TABLE knew AS SELECT public.create_credit_card(
  '{"name":"Nueva","currency":"DOP","credit_limit":20000,"available":17000,"cutoff_day":5,"payoff_day":25}') AS id;
-- A card with history since Nov 1 (as one created from its statement): owes 4,000 at the Dec 5 cutoff.
CREATE TEMP TABLE kold AS SELECT public.create_credit_card(
  '{"name":"Vieja","currency":"DOP","credit_limit":20000,"available":20000,"cutoff_day":5,"payoff_day":25}') AS id;
-- A dual card added on Dec 9 owing 2,000 and US$ 30.
CREATE TEMP TABLE kdual AS SELECT public.create_credit_card(
  '{"name":"Bimoneda","currency":"DOP","credit_limit":50000,"available":48000,"dual":true,"debt_secondary":30,"usd_rate":60,"cutoff_day":5,"payoff_day":25}') AS id;

-- History starts are fixed so the test does not depend on the day it runs.
RESET ROLE;
UPDATE public.accounts SET history_from = '2026-12-09' WHERE id IN ((SELECT id FROM knew), (SELECT id FROM kdual));
UPDATE public.accounts SET history_from = '2026-11-01' WHERE id = (SELECT id FROM kold);
SET LOCAL ROLE authenticated;

-- K1. Added after its cutoff: what it owed on Dec 5 is unknown; the due date is known.
SELECT pg_temp.eq(pg_temp.cycle((SELECT id FROM knew), '2026-12-09'),
  'cut=2026-12-05 due=2026-12-25 st=/(unknown) paid=0/ pend=/',
  'K1 a card added after its cutoff: statement and pending unknown, due date known');

-- K2. A payment is counted; what is left stays unknown.
SELECT public.save_transaction(jsonb_build_object('type','transfer','account_id','f0000000-0000-0000-0000-000000000001',
  'transfer_to_account_id',(SELECT id FROM knew),'amount',1000,'date','2026-12-10')) IS NOT NULL;
SELECT pg_temp.eq(pg_temp.cycle((SELECT id FROM knew), '2026-12-11'),
  'cut=2026-12-05 due=2026-12-25 st=/(unknown) paid=1000/ pend=/',
  'K2 the payment is counted; what is left is still unknown');

-- K3. The bank's statement balance is given: it rules.
SELECT public.record_card_statement(jsonb_build_object('card_id', (SELECT id FROM knew), 'cutoff_date', '2026-12-05',
  'statement_balance_primary', 2500, 'source', 'manual')) IS NOT NULL;
SELECT pg_temp.eq(pg_temp.cycle((SELECT id FROM knew), '2026-12-11'),
  'cut=2026-12-05 due=2026-12-25 st=2500/(bank) paid=1000/ pend=1500/',
  'K3 the bank''s balance rules: 2,500 - 1,000 = 1,500 left');

-- K4. From the next cutoff on, the cycle is computed from its history.
SELECT pg_temp.eq((SELECT statement_source FROM public.credit_card_cycle((SELECT id FROM knew), '2027-01-06')), 'computed',
  'K4 the next cycle is computed from the history');

-- K5. Dual card: the bank gave only the peso balance; the dollar side stays unknown. (It owes 200 in
-- pesos: the US$ 30 take 1,800 of the shared limit; a recorded balance above that would be capped.)
SELECT public.record_card_statement(jsonb_build_object('card_id', (SELECT id FROM kdual), 'cutoff_date', '2026-12-05',
  'statement_balance_primary', 200, 'source', 'manual')) IS NOT NULL;
SELECT pg_temp.eq(pg_temp.cycle((SELECT id FROM kdual), '2026-12-11'),
  'cut=2026-12-05 due=2026-12-25 st=200/(bank) paid=0/0 pend=200/',
  'K5 dual card: pesos from the bank, dollars unknown');

-- K6. A refund after the cutoff counts as paid. K8: one before the cutoff is already in the statement.
SELECT public.save_transaction(jsonb_build_object('type','expense','account_id',(SELECT id FROM kold),'amount',4500,'date','2026-11-20')) IS NOT NULL;
SELECT public.save_transaction(jsonb_build_object('type','income','account_id',(SELECT id FROM kold),'amount',500,'date','2026-11-25','description','Devolucion previa')) IS NOT NULL;
SELECT public.save_transaction(jsonb_build_object('type','income','account_id',(SELECT id FROM kold),'amount',1000,'date','2026-12-07','description','Devolucion')) IS NOT NULL;
SELECT pg_temp.eq(pg_temp.cycle((SELECT id FROM kold), '2026-12-09'),
  'cut=2026-12-05 due=2026-12-25 st=4000/(computed) paid=1000/ pend=3000/',
  'K6 a refund after the cutoff counts as paid (K8: the earlier one is inside the 4,000)');

-- K9. History from before the cutoff (a card created from its statement): computed, never unknown.
SELECT pg_temp.eq((SELECT statement_source FROM public.credit_card_cycle((SELECT id FROM kold), '2026-12-09')), 'computed',
  'K9 a card whose history starts before the cutoff is computed');

-- K7. A balance adjustment after the cutoff is not a payment.
RESET ROLE;
INSERT INTO public.transactions (user_id, account_id, type, amount, description, date, is_balance_adjustment, origin)
VALUES ('00000000-0000-0000-0000-0000000000f1', (SELECT id FROM kold), 'income', 200, 'Ajuste de saldo', '2026-12-08', true, 'adjustment');
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq((SELECT paid_primary FROM public.credit_card_cycle((SELECT id FROM kold), '2026-12-09')), 1000::numeric,
  'K7 a balance adjustment after the cutoff is not counted as paid');

-- Payments still count once (the existing card_statement_cycle test covers the rest).
SELECT pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint, 'every balance matches its history');

ROLLBACK;
