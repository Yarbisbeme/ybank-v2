-- What is left of a card's statement never exceeds what it owes today (migration 20261209800000,
-- doc 09 "Lo pendiente del corte", L1-L5). Run against a LOCAL database only; rolled back.
-- Fictitious data, fixed dates.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

CREATE FUNCTION pg_temp.pend(card uuid, today date) RETURNS text LANGUAGE sql AS $$
  SELECT format('pend=%s/%s min=%s/%s', pending_primary, pending_secondary, minimum_pending_primary, minimum_pending_secondary)
  FROM public.credit_card_cycle(card, today)
$$;
GRANT EXECUTE ON FUNCTION pg_temp.pend(uuid, date) TO authenticated;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000f2', 'card-cap@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance) VALUES
  ('f2000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000f2', 'Ahorros', 'savings', 'DOP', 100000, 100000),
  ('f2000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000f2', 'Dólares', 'savings', 'USD', 1000, 1000);

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f2","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

-- L1. The owner's case: a dual card added on Dec 1, after its Nov 10 cutoff, owing 1,000 and US$ 35;
-- the bank's balance recorded only in pesos; both sides paid off after the cutoff.
CREATE TEMP TABLE l1 AS SELECT public.create_credit_card(
  '{"name":"Bimoneda","currency":"DOP","credit_limit":50000,"available":49000,"dual":true,"debt_secondary":35,"usd_rate":60,"cutoff_day":10,"payoff_day":7}') AS id;
CREATE TEMP TABLE l1usd AS SELECT id FROM public.accounts WHERE linked_card_id = (SELECT id FROM l1);
CREATE TEMP TABLE kmid AS SELECT public.create_credit_card(
  '{"name":"Debe hoy","currency":"DOP","credit_limit":20000,"available":19500,"cutoff_day":10,"payoff_day":7}') AS id;
CREATE TEMP TABLE kold AS SELECT public.create_credit_card(
  '{"name":"Vieja","currency":"DOP","credit_limit":20000,"available":20000,"cutoff_day":10,"payoff_day":7}') AS id;
RESET ROLE;
UPDATE public.accounts SET history_from = '2026-12-01' WHERE id IN ((SELECT id FROM l1), (SELECT id FROM kmid));
UPDATE public.accounts SET history_from = '2026-10-01' WHERE id = (SELECT id FROM kold);
SET LOCAL ROLE authenticated;

SELECT public.record_card_statement(jsonb_build_object('card_id', (SELECT id FROM l1), 'cutoff_date', '2026-11-10',
  'statement_balance_primary', 1000, 'minimum_payment_primary', 300, 'source', 'manual')) IS NOT NULL;
SELECT public.save_transaction(jsonb_build_object('type','transfer','account_id','f2000000-0000-0000-0000-000000000001',
  'transfer_to_account_id',(SELECT id FROM l1),'amount',1000,'date','2026-12-02')) IS NOT NULL;
SELECT public.save_transaction(jsonb_build_object('type','transfer','account_id','f2000000-0000-0000-0000-000000000002',
  'transfer_to_account_id',(SELECT id FROM l1usd),'amount',35,'date','2026-12-02')) IS NOT NULL;
SELECT pg_temp.eq(pg_temp.pend((SELECT id FROM l1), '2026-12-09'), 'pend=0/0 min=0/',
  'L1 owing nothing on either side: nothing is left, even on the side whose statement is unknown');

-- L2. Unknown statement while owing something today: still unknown, never invented.
SELECT pg_temp.eq(pg_temp.pend((SELECT id FROM kmid), '2026-12-09'), 'pend=/ min=/',
  'L2 unknown statement and a debt today: what is left stays unknown');

-- L3. Statement 4,000 (computed), and a balance adjustment after the cutoff leaves 2,500 owed today.
SELECT public.save_transaction(jsonb_build_object('type','expense','account_id',(SELECT id FROM kold),'amount',4000,'date','2026-11-05')) IS NOT NULL;
RESET ROLE;
INSERT INTO public.transactions (user_id, account_id, type, amount, description, date, is_balance_adjustment, origin)
VALUES ('00000000-0000-0000-0000-0000000000f2', (SELECT id FROM kold), 'income', 1500, 'Ajuste de saldo', '2026-11-20', true, 'adjustment');
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(pg_temp.pend((SELECT id FROM kold), '2026-11-25'), 'pend=2500/ min=/',
  'L3 what is left is capped at what is owed today (2,500, not 4,000)');

-- L4. A purchase after the cutoff raises today's debt, not what is left of the statement.
SELECT public.save_transaction(jsonb_build_object('type','expense','account_id',(SELECT id FROM kold),'amount',3000,'date','2026-11-22')) IS NOT NULL;
SELECT pg_temp.eq(pg_temp.pend((SELECT id FROM kold), '2026-11-25'), 'pend=4000/ min=/',
  'L4 owing more today, what is left is the statement''s 4,000');

-- L5. A recorded statement, unpaid, with that debt today: all of it is still owed, minimum too.
SELECT public.record_card_statement(jsonb_build_object('card_id', (SELECT id FROM kmid), 'cutoff_date', '2026-11-10',
  'statement_balance_primary', 500, 'minimum_payment_primary', 100, 'source', 'manual')) IS NOT NULL;
SELECT pg_temp.eq(pg_temp.pend((SELECT id FROM kmid), '2026-12-09'), 'pend=500/ min=100/',
  'L5 an unpaid recorded statement within today''s debt is still owed in full');

SELECT pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint, 'every balance matches its history');

ROLLBACK;
