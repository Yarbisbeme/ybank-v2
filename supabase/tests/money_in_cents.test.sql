-- Balances and adjustments are stored in whole cents (migration 20261208100000). Run against a
-- LOCAL database only; everything runs inside a transaction that is rolled back.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

-- Cents only: no digit after the second decimal.
CREATE FUNCTION pg_temp.cents(v numeric) RETURNS boolean LANGUAGE sql AS $$ SELECT v = round(v, 2) $$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000c1', 'cents@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance) VALUES
  ('ce000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1', 'Ahorros', 'savings', 'DOP', 1000, 1000);

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

-- ---------------------------------------------------------------- M1: creating a dual card
-- Limit 19,000; the bank shows 15,000 available and US$ 35.48 owed; rate 62.90.
-- 35.48 x 62.90 = 2,231.692: the peso side must open at -1,768.31, not -1,768.308.
CREATE TEMP TABLE card AS SELECT public.create_credit_card(
  '{"name":"Clásica","currency":"DOP","credit_limit":19000,"available":15000,"dual":true,"debt_secondary":35.48,"usd_rate":62.9}') AS id;
CREATE TEMP TABLE usd AS SELECT id FROM public.accounts WHERE linked_card_id = (SELECT id FROM card);
SELECT pg_temp.eq((SELECT current_balance FROM public.accounts WHERE id = (SELECT id FROM card)), -1768.31::numeric,
  'M1 dual card opens its peso side in cents');
SELECT pg_temp.eq((SELECT initial_balance FROM public.accounts WHERE id = (SELECT id FROM card)), -1768.31::numeric,
  'M1 and its opening balance too');

-- ---------------------------------------------------------------- M2: a card whose own currency is USD
-- Divides by the rate: 2,000 / 62.90 = 31.796… dollars.
CREATE TEMP TABLE card_usd AS SELECT public.create_credit_card(
  '{"name":"Dólar","currency":"USD","credit_limit":1000,"available":900,"dual":true,"debt_secondary":2000,"usd_rate":62.9}') AS id;
SELECT pg_temp.eq((SELECT current_balance FROM public.accounts WHERE id = (SELECT id FROM card_usd)), -68.20::numeric,
  'M2 USD card: the peso debt in dollars is rounded to the cent');

-- ---------------------------------------------------------------- M3: editing a dual card with what the bank shows
-- Staging, 2026-12-07: these edits recorded "Ajuste de saldo" rows of 29.4864 and 61.3804.
SELECT public.set_card_balances((SELECT id FROM card), 14000.50, 12.34, 62.9);
SELECT pg_temp.eq((SELECT bool_and(pg_temp.cents(amount)) FROM public.transactions
                    WHERE is_balance_adjustment AND account_id IN ((SELECT id FROM card), (SELECT id FROM usd))), true,
  'M3 set_card_balances records adjustments in cents');
SELECT pg_temp.eq((SELECT current_balance FROM public.accounts WHERE id = (SELECT id FROM card)), -4223.31::numeric,
  'M3 peso side = 14,000.50 - 19,000 + 12.34 x 62.90 (776.186) rounded');
SELECT pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint,
  'M3 history still matches every balance');

-- ---------------------------------------------------------------- M4: any caller of set_account_balance
SELECT public.set_account_balance('ce000000-0000-0000-0000-000000000001', 1234.5678);
SELECT pg_temp.eq((SELECT current_balance FROM public.accounts WHERE id = 'ce000000-0000-0000-0000-000000000001'), 1234.57::numeric,
  'M4 set_account_balance stores the balance rounded to the cent');
SELECT pg_temp.eq((SELECT amount FROM public.transactions WHERE account_id = 'ce000000-0000-0000-0000-000000000001' AND is_balance_adjustment),
  234.57::numeric, 'M4 and its adjustment is in cents');
SELECT pg_temp.eq(public.set_account_balance('ce000000-0000-0000-0000-000000000001', 1234.571) IS NULL, true,
  'M4 asking for the same balance (to the cent) records nothing');

ROLLBACK;
