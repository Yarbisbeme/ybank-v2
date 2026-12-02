-- save_account: create and edit accounts in one atomic call (20261202100000_save_account.sql).
-- Scenarios SA1-SA13. Run against a LOCAL database (npm run test:sql). Rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;
CREATE FUNCTION pg_temp.err(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_detail text;
BEGIN
  EXECUTE p_sql;
  RETURN NULL;
EXCEPTION WHEN others THEN
  GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
  RETURN coalesce(CASE WHEN v_detail LIKE '{%' THEN v_detail::jsonb->>'code' END, SQLERRM);
END $$;
CREATE FUNCTION pg_temp.acc(p uuid) RETURNS public.accounts LANGUAGE sql SECURITY DEFINER AS $$
  SELECT * FROM public.accounts WHERE id = p
$$;
CREATE FUNCTION pg_temp.side(p uuid) RETURNS public.accounts LANGUAGE sql SECURITY DEFINER AS $$
  SELECT * FROM public.accounts WHERE linked_card_id = p
$$;
CREATE FUNCTION pg_temp.adjustments(p uuid) RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$
  SELECT count(*) FROM public.transactions WHERE account_id = p AND is_balance_adjustment
$$;
GRANT EXECUTE ON FUNCTION pg_temp.eq(anyelement, anyelement, text), pg_temp.err(text), pg_temp.acc(uuid), pg_temp.side(uuid), pg_temp.adjustments(uuid) TO authenticated;

DELETE FROM public.market_rates;
SELECT public.store_market_rate(60, 'manual');

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000a9', 'a9@test.local'),
  ('00000000-0000-0000-0000-0000000000aa', 'aa@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, credit_limit, initial_balance, current_balance) VALUES
  ('aa000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000aa', 'Ajena', 'savings', 'DOP', NULL, 100, 100);

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a9","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE r jsonb; v_save uuid; v_card uuid; v_dual uuid; a public.accounts;
BEGIN
  -- SA1. A savings account with its opening balance and the app's defaults.
  r := public.save_account('{"name":"Ahorro","type":"savings","currency":"DOP","initial_balance":5000}');
  v_save := (r->>'id')::uuid;
  a := pg_temp.acc(v_save);
  PERFORM pg_temp.eq(a.current_balance, 5000::numeric, 'SA1 opening balance');
  PERFORM pg_temp.eq(a.custom_pattern::text, 'curve', 'SA1 default pattern');
  PERFORM pg_temp.eq(a.include_in_net_worth, true, 'SA1 in net worth by default');

  -- SA2. A card is entered by what is left: 40,000 available of 50,000 -> owes 10,000.
  r := public.save_account('{"name":"Visa","type":"credit_card","currency":"DOP","credit_limit":50000,"available_balance":40000}');
  v_card := (r->>'id')::uuid;
  PERFORM pg_temp.eq((pg_temp.acc(v_card)).current_balance, -10000::numeric, 'SA2 opening debt');

  -- SA3. A card without a limit is refused (also for clients that do not validate).
  PERFORM pg_temp.eq(pg_temp.err($q$SELECT public.save_account('{"name":"Sin limite","type":"credit_card","currency":"DOP"}')$q$),
                     'ybank.credit_limit_required', 'SA3 card without limit');

  -- SA4. A dual card in one call: both sides, opening debts, style and net-worth flag together.
  r := public.save_account('{"name":"Master","type":"credit_card","currency":"DOP","credit_limit":50000,"available_balance":40000,
    "dollar_side":{"mode":"create"},"debt_secondary":100,"usd_rate":60,"color":"#112233","include_in_net_worth":false}');
  v_dual := (r->>'id')::uuid;
  PERFORM pg_temp.eq((pg_temp.acc(v_dual)).current_balance, -4000::numeric, 'SA4 peso debt (10,000 - 100 x 60)');
  PERFORM pg_temp.eq((pg_temp.side(v_dual)).current_balance, -100::numeric, 'SA4 dollar side debt');
  PERFORM pg_temp.eq((pg_temp.acc(v_dual)).color, '#112233', 'SA4 style saved in the same call');
  PERFORM pg_temp.eq((pg_temp.side(v_dual)).include_in_net_worth, false, 'SA4 dollar side follows the net-worth flag');

  -- SA6. A non-card balance sent -> one visible adjustment.
  r := public.save_account(jsonb_build_object('id', v_save, 'current_balance', 5200));
  PERFORM pg_temp.eq((r->>'adjusted')::boolean, true, 'SA6 adjusted');
  PERFORM pg_temp.eq((pg_temp.acc(v_save)).current_balance, 5200::numeric, 'SA6 new balance');
  PERFORM pg_temp.eq(pg_temp.adjustments(v_save), 1::bigint, 'SA6 one adjustment movement');

  -- SA7. A simple card: "available" sent -> its debt follows.
  r := public.save_account(jsonb_build_object('id', v_card, 'available_balance', 45000));
  PERFORM pg_temp.eq((pg_temp.acc(v_card)).current_balance, -5000::numeric, 'SA7 available 45,000 -> owes 5,000');

  -- SA8. A dollar side added to an existing card, with its debt and the new available.
  r := public.save_account(jsonb_build_object('id', v_card, 'dollar_side', jsonb_build_object('mode', 'create'),
    'debt_secondary', 50, 'available_balance', 44000, 'usd_rate', 60));
  PERFORM pg_temp.eq((pg_temp.side(v_card)).current_balance, -50::numeric, 'SA8 dollar side created with its debt');
  PERFORM pg_temp.eq((pg_temp.acc(v_card)).current_balance, -3000::numeric, 'SA8 peso debt (6,000 - 50 x 60)');

  -- SA9. Only the dollar debt edited on a dual card.
  r := public.save_account(jsonb_build_object('id', v_card, 'debt_secondary', 80));
  PERFORM pg_temp.eq((pg_temp.side(v_card)).current_balance, -80::numeric, 'SA9 dollar debt updated');

  -- SA10. A dual card keeps its currency; its dollar side keeps the shared limit and the card's
  --       net-worth flag; the card's flag propagates to it.
  r := public.save_account(jsonb_build_object('id', v_card, 'currency', 'USD', 'include_in_net_worth', false));
  PERFORM pg_temp.eq((pg_temp.acc(v_card)).currency::text, 'DOP', 'SA10 dual card keeps its currency');
  PERFORM pg_temp.eq((pg_temp.side(v_card)).include_in_net_worth, false, 'SA10 net-worth flag propagated');
  r := public.save_account(jsonb_build_object('id', (pg_temp.side(v_card)).id, 'credit_limit', 999, 'include_in_net_worth', true));
  PERFORM pg_temp.eq((pg_temp.side(v_card)).credit_limit, NULL::numeric, 'SA10 dollar side has no own limit');
  PERFORM pg_temp.eq((pg_temp.side(v_card)).include_in_net_worth, false, 'SA10 dollar side keeps the card''s flag');

  -- SA11. Atomic: the name is updated first, then linking an account that does not exist fails;
  --       nothing is half-saved.
  r := public.save_account('{"name":"Simple","type":"credit_card","currency":"DOP","credit_limit":10000,"available_balance":10000}');
  PERFORM pg_temp.eq(pg_temp.err(format($q$SELECT public.save_account('{"id":"%s","name":"Nombre nuevo","dollar_side":{"mode":"link","account_id":"aa000000-0000-0000-0000-0000000000ff"}}')$q$, r->>'id')) IS NOT NULL,
                     true, 'SA11 the failing save is refused');
  PERFORM pg_temp.eq((pg_temp.acc((r->>'id')::uuid)).name, 'Simple', 'SA11 nothing half-saved (the name did not change)');

  -- SA12. Someone else's account: not found, untouched.
  PERFORM pg_temp.eq(pg_temp.err($q$SELECT public.save_account('{"id":"aa000000-0000-0000-0000-000000000001","name":"Mia"}')$q$),
                     'ybank.account_not_found', 'SA12 another user''s account');

  -- SA13. An empty name is refused on edit too.
  PERFORM pg_temp.eq(pg_temp.err(format($q$SELECT public.save_account('{"id":"%s","name":"  "}')$q$, v_save)),
                     'ybank.name_required', 'SA13 empty name');
END $$;
RESET ROLE;

-- SA5. Saving only the style of a dual card adjusts nothing, even though today's rate moved.
SELECT public.store_market_rate(65, 'manual');
SET LOCAL ROLE authenticated;
DO $$
DECLARE r jsonb; v_dual uuid := (SELECT id FROM public.accounts WHERE name = 'Master');
BEGIN
  r := public.save_account(jsonb_build_object('id', v_dual, 'color', '#445566'));
  PERFORM pg_temp.eq((r->>'adjusted')::boolean, false, 'SA5 style only: no adjustment');
  PERFORM pg_temp.eq(pg_temp.adjustments(v_dual), 0::bigint, 'SA5 no adjustment movement');
  PERFORM pg_temp.eq((pg_temp.acc(v_dual)).current_balance, -4000::numeric, 'SA5 same debt with another rate');
  PERFORM pg_temp.eq((pg_temp.acc(v_dual)).color, '#445566', 'SA5 style changed');
END $$;
RESET ROLE;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT name FROM public.accounts WHERE id = 'aa000000-0000-0000-0000-000000000001'), 'Ajena', 'SA12 untouched');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint, 'every balance matches its history');
END $$;

ROLLBACK;
