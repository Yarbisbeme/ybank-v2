-- Tests for exchange rates in the database (backend plan, step 2): market_rates, bank_rate(),
-- and the cross-currency side derived by save_transaction / the dual-card functions.
-- Run against a LOCAL database (npm run test:sql). Rolled back. Fictitious bank and accounts.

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
GRANT EXECUTE ON FUNCTION pg_temp.eq(anyelement, anyelement, text), pg_temp.err(text) TO authenticated;

-- Start from no rates at all, whatever the local cron fetched.
DELETE FROM public.market_rates;
DELETE FROM public.market_rate_requests;

INSERT INTO public.institutions (id, name, exchange_rate_adjustment, exchange_rate_buy_adjustment)
VALUES ('d0000000-0000-0000-0000-0000000000b1', 'Banco Prueba', 1.50, 1.00);
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000d0', 'd0@test.local');
INSERT INTO public.accounts (id, user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance) VALUES
  ('d0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000d0', 'd0000000-0000-0000-0000-0000000000b1', 'Pesos', 'savings', 'DOP', NULL, 100000, 100000),
  ('d0000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000d0', 'd0000000-0000-0000-0000-0000000000b1', 'Dolares', 'savings', 'USD', NULL, 1000, 1000),
  ('d0000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000d0', 'd0000000-0000-0000-0000-0000000000b1', 'Pesos 2', 'checking', 'DOP', NULL, 0, 0);

-- 1. No rate: nothing is made up.
DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.market_rate()), 0::bigint, '1 no market rate');
  PERFORM pg_temp.eq(public.bank_rate('d0000000-0000-0000-0000-0000000000b1', 'sell'), NULL::numeric, '1 no bank rate');
  PERFORM pg_temp.eq(public.exchange_rate_quote('d0000000-0000-0000-0000-0000000000b1'), NULL::jsonb, '1 no quote');
END $$;

-- 2. Storing rates: refused when absurd, manual wins over fetched, old ones expire.
DO $$ BEGIN
  PERFORM pg_temp.eq(public.store_market_rate(0, 'api'), false, '2 zero refused');
  PERFORM pg_temp.eq(public.store_market_rate(59.5, 'api', public.today_rd() - 1), true, '2 yesterday stored');
  PERFORM pg_temp.eq(public.store_market_rate(0.0168, 'api'), false, '2 inverted answer refused (>20% jump)');
  PERFORM pg_temp.eq(public.store_market_rate(59.8, 'api'), true, '2 today stored');
  PERFORM pg_temp.eq((SELECT rate FROM public.market_rate()), 59.8::numeric, '2 newest in use');
  PERFORM pg_temp.eq(public.store_market_rate(60, 'manual'), true, '2 manual pin stored');
  PERFORM pg_temp.eq(public.store_market_rate(59.9, 'api'), false, '2 fetched rate does not replace the pin');
  PERFORM pg_temp.eq((SELECT rate FROM public.market_rate()), 60::numeric, '2 pin in use');
  PERFORM pg_temp.eq(public.store_market_rate(80, 'manual'), true, '2 an operator may pin any rate');
  PERFORM pg_temp.eq(public.store_market_rate(60, 'manual'), true, '2 pin back to 60');

  -- A rate older than 3 days does not count.
  UPDATE public.market_rates SET rate_date = rate_date - 10;
  PERFORM pg_temp.eq((SELECT count(*) FROM public.market_rate()), 0::bigint, '2 stale rates are no rate');
  UPDATE public.market_rates SET rate_date = rate_date + 10;
END $$;

-- 3. Bank rate: market 60 + sell spread 1.50 / - buy spread 1.00.
DO $$ BEGIN
  PERFORM pg_temp.eq(public.bank_rate('d0000000-0000-0000-0000-0000000000b1', 'sell'), 61.50::numeric, '3 sell');
  PERFORM pg_temp.eq(public.bank_rate('d0000000-0000-0000-0000-0000000000b1', 'buy'), 59.00::numeric, '3 buy');
  PERFORM pg_temp.eq(public.bank_rate(NULL, 'sell'), 60.00::numeric, '3 no bank: market rate');
  PERFORM pg_temp.eq((public.exchange_rate_quote('d0000000-0000-0000-0000-0000000000b1', 'buy'))->>'rate', '59.00', '3 quote rate');
  PERFORM pg_temp.eq((public.exchange_rate_quote('d0000000-0000-0000-0000-0000000000b1', 'buy'))->>'institutionName', 'Banco Prueba', '3 quote bank');
END $$;

-- 4. Transfers between currencies, saved by the user.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d0","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE v_id uuid; t public.transactions;
BEGIN
  PERFORM pg_temp.eq((SELECT rate FROM public.market_rate()), 60::numeric, '4 the user reads the market rate');

  -- DOP -> USD, only what leaves: the bank sells dollars at 61.50.
  v_id := public.save_transaction('{"type":"transfer","account_id":"d0000000-0000-0000-0000-000000000001","transfer_to_account_id":"d0000000-0000-0000-0000-000000000002","amount":6150,"date":"2026-12-01"}');
  SELECT * INTO t FROM public.transactions WHERE id = v_id;
  PERFORM pg_temp.eq(t.target_amount, 100.00::numeric, '4a DOP->USD arrives 100');
  PERFORM pg_temp.eq(t.exchange_rate, 61.50::numeric, '4a bank sell rate kept');

  -- USD -> DOP: the bank buys at 59.
  v_id := public.save_transaction('{"type":"transfer","account_id":"d0000000-0000-0000-0000-000000000002","transfer_to_account_id":"d0000000-0000-0000-0000-000000000001","amount":100,"date":"2026-12-01"}');
  SELECT * INTO t FROM public.transactions WHERE id = v_id;
  PERFORM pg_temp.eq(t.target_amount, 5900.00::numeric, '4b USD->DOP arrives 5900');
  PERFORM pg_temp.eq(t.exchange_rate, 59.00::numeric, '4b bank buy rate kept');

  -- The receipt's rate wins, and the cents are rounded like the bank: 1000 / 58.47.
  v_id := public.save_transaction('{"type":"transfer","account_id":"d0000000-0000-0000-0000-000000000001","transfer_to_account_id":"d0000000-0000-0000-0000-000000000002","amount":1000,"exchange_rate":58.47,"date":"2026-12-01"}');
  SELECT * INTO t FROM public.transactions WHERE id = v_id;
  PERFORM pg_temp.eq(t.target_amount, 17.10::numeric, '4c receipt rate, rounded');
  PERFORM pg_temp.eq(t.exchange_rate, 58.47::numeric, '4c receipt rate kept');

  -- Only what must arrive (a card payment of US$ 140.33): what leaves is derived.
  v_id := public.save_transaction('{"type":"transfer","account_id":"d0000000-0000-0000-0000-000000000001","transfer_to_account_id":"d0000000-0000-0000-0000-000000000002","target_amount":140.33,"exchange_rate":58.47,"date":"2026-12-01"}');
  SELECT * INTO t FROM public.transactions WHERE id = v_id;
  PERFORM pg_temp.eq(t.amount, 8205.10::numeric, '4d source derived from what arrives');
  PERFORM pg_temp.eq(t.target_amount, 140.33::numeric, '4d what arrives kept');

  -- Both sides given: stored as given.
  v_id := public.save_transaction('{"type":"transfer","account_id":"d0000000-0000-0000-0000-000000000002","transfer_to_account_id":"d0000000-0000-0000-0000-000000000001","amount":10,"target_amount":595,"date":"2026-12-01"}');
  SELECT * INTO t FROM public.transactions WHERE id = v_id;
  PERFORM pg_temp.eq(t.target_amount, 595::numeric, '4e both sides kept');

  -- Same currency, only what arrives: that is the amount.
  v_id := public.save_transaction('{"type":"transfer","account_id":"d0000000-0000-0000-0000-000000000001","transfer_to_account_id":"d0000000-0000-0000-0000-000000000003","target_amount":500,"date":"2026-12-01"}');
  SELECT * INTO t FROM public.transactions WHERE id = v_id;
  PERFORM pg_temp.eq(t.target_amount, 500::numeric, '4f same currency target');
  PERFORM pg_temp.eq(t.exchange_rate, NULL::numeric, '4f no rate stored');

  -- Editing keeps the rate it was saved with.
  PERFORM public.save_transaction(jsonb_build_object('id', v_id, 'type', 'transfer', 'account_id', 'd0000000-0000-0000-0000-000000000001',
    'transfer_to_account_id', 'd0000000-0000-0000-0000-000000000002', 'amount', 1230, 'exchange_rate', 61.5, 'date', '2026-12-01'));
  SELECT * INTO t FROM public.transactions WHERE id = v_id;
  PERFORM pg_temp.eq(t.target_amount, 20.00::numeric, '4g edited to another currency');

  -- An expense still needs its amount.
  PERFORM pg_temp.eq(pg_temp.err($q$SELECT public.save_transaction('{"type":"expense","account_id":"d0000000-0000-0000-0000-000000000001","target_amount":5}')$q$),
                     'ybank.amount_must_be_positive', '4h expense without amount');
  PERFORM pg_temp.eq(pg_temp.err($q$SELECT public.save_transaction('{"type":"transfer","account_id":"d0000000-0000-0000-0000-000000000001","transfer_to_account_id":"d0000000-0000-0000-0000-000000000002","target_amount":0}')$q$),
                     'ybank.amount_must_be_positive', '4i nothing arrives');
END $$;
RESET ROLE;

-- 5. Dual cards use the bank's rate when the form sends none.
SET LOCAL ROLE authenticated;
DO $$
DECLARE v_card uuid; s record;
BEGIN
  v_card := public.create_credit_card('{"name":"Visa Prueba","institution_id":"d0000000-0000-0000-0000-0000000000b1","currency":"DOP","credit_limit":50000,"available":40000,"dual":true,"debt_secondary":100}');
  -- 40000 available with US$ 100 of dollar debt at 61.50: the peso debt is 10000 - 6150.
  PERFORM pg_temp.eq((SELECT current_balance FROM public.accounts WHERE id = v_card), -3850::numeric, '5a opening peso debt at the bank rate');
  SELECT * INTO s FROM public.credit_card_summary(v_card);
  PERFORM pg_temp.eq(s.available, 40000::numeric, '5b summary without a rate uses the bank rate');

  PERFORM public.set_card_balances(v_card, 30000);
  PERFORM pg_temp.eq((SELECT current_balance FROM public.accounts WHERE id = v_card), -13850::numeric, '5c set_card_balances at the bank rate');
END $$;
RESET ROLE;

-- 6. Without any rate, a missing side cannot be derived.
DELETE FROM public.market_rates;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM pg_temp.eq(pg_temp.err($q$SELECT public.save_transaction('{"type":"transfer","account_id":"d0000000-0000-0000-0000-000000000001","transfer_to_account_id":"d0000000-0000-0000-0000-000000000002","amount":100}')$q$),
                     'ybank.exchange_rate_unavailable', '6a no rate: ask for the receipt''s');
  PERFORM pg_temp.eq(pg_temp.err($q$SELECT public.create_credit_card('{"name":"Sin tasa","currency":"DOP","credit_limit":1000,"dual":true}')$q$),
                     'ybank.dual_card_rate_required', '6b dual card without rate');
END $$;
RESET ROLE;

-- 7. Users cannot write rates.
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM pg_temp.eq(pg_temp.err($q$SELECT public.store_market_rate(1, 'manual')$q$) LIKE 'permission denied%', true, '7a store is not exposed');
  PERFORM pg_temp.eq(pg_temp.err($q$INSERT INTO public.market_rates (rate_date, rate, source) VALUES (current_date, 1, 'manual')$q$) LIKE '%row-level security%', true, '7b no direct writes');
END $$;
RESET ROLE;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint, 'every balance matches its history');
END $$;

ROLLBACK;
