-- Tests for save_transaction / delete_transaction (Phase 2.3d). Run against a LOCAL database only:
--   docker exec -i supabase_db_ybank-v2 psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/save_transaction.test.sql
-- Everything runs inside a transaction that is rolled back.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

CREATE FUNCTION pg_temp.bal(acc uuid) RETURNS numeric LANGUAGE sql AS
  $$ SELECT current_balance FROM public.accounts WHERE id = acc $$;

CREATE FUNCTION pg_temp.items(p_tx uuid) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(name || '=' || unit_price, ' + ' ORDER BY tax_rule_id NULLS FIRST, name), '')
  FROM public.transaction_items WHERE transaction_id = p_tx
$$;

CREATE FUNCTION pg_temp.save(j jsonb) RETURNS uuid LANGUAGE sql AS $$ SELECT public.save_transaction(j) $$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'a@test.local'),
  ('00000000-0000-0000-0000-0000000000b2', 'b@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, credit_limit, initial_balance, current_balance) VALUES
  ('5a000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'Main', 'checking', 'DOP', NULL, 100000, 100000),
  ('5a000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a1', 'Savings', 'savings', 'DOP', NULL, 0, 0),
  ('5a000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000a1', 'Card', 'credit_card', 'DOP', 50000, -10000, -10000),
  ('5a000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000a1', 'Dollars', 'savings', 'USD', NULL, 1000, 1000),
  ('5a000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-0000000000b2', 'B', 'checking', 'DOP', NULL, 0, 0);
INSERT INTO public.tags (id, user_id, name) VALUES
  ('5b000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'viaje'),
  ('5b000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a1', 'casa'),
  ('5b000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-0000000000b2', 'ajena');

-- No market rate: a cross-currency transfer without its destination amount cannot be derived
-- (exchange_rates.test.sql covers the derivation with a rate).
DELETE FROM public.market_rates;

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

-- ---------------------------------------------------------------- income / expense
DO $$
DECLARE v uuid := pg_temp.save('{"type":"expense","account_id":"5a000000-0000-0000-0000-000000000001","amount":1500,"description":"super","date":"2026-11-27","tag_ids":["5b000000-0000-0000-0000-000000000001"]}');
BEGIN
  PERFORM pg_temp.eq(pg_temp.bal('5a000000-0000-0000-0000-000000000001'), 98500::numeric, 'expense debits');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.transaction_tags WHERE transaction_id = v), 1::bigint, 'tags saved with the movement');
  -- Edit: amount and tags replaced together.
  PERFORM pg_temp.save(jsonb_build_object('id', v, 'type', 'expense', 'account_id', '5a000000-0000-0000-0000-000000000001', 'amount', 2000,
    'description', 'super', 'date', '2026-11-27', 'tag_ids', jsonb_build_array('5b000000-0000-0000-0000-000000000002')));
  PERFORM pg_temp.eq(pg_temp.bal('5a000000-0000-0000-0000-000000000001'), 98000::numeric, 'edit expense: balance follows');
  PERFORM pg_temp.eq((SELECT string_agg(t.name, ',') FROM public.transaction_tags tt JOIN public.tags t ON t.id = tt.tag_id WHERE tt.transaction_id = v), 'casa', 'edit: tags replaced');
END $$;

-- Split expense: items must add up.
DO $$
DECLARE v uuid := pg_temp.save('{"type":"expense","account_id":"5a000000-0000-0000-0000-000000000001","amount":300,"date":"2026-11-27","items":[{"name":"pan","unit_price":100},{"name":"leche","unit_price":200}]}');
BEGIN
  PERFORM pg_temp.eq(pg_temp.items(v), 'leche=200 + pan=100', 'split items saved');
END $$;
DO $$
BEGIN
  PERFORM pg_temp.save('{"type":"expense","account_id":"5a000000-0000-0000-0000-000000000001","amount":300,"date":"2026-11-27","items":[{"name":"pan","unit_price":100}]}');
  RAISE EXCEPTION 'FAIL split not adding up was accepted';
EXCEPTION WHEN check_violation THEN RAISE NOTICE 'ok  split that does not add up is rejected';
END $$;

-- ---------------------------------------------------------------- transfers
-- Own transfer: exempt, one item.
DO $$
DECLARE v uuid := pg_temp.save('{"type":"transfer","account_id":"5a000000-0000-0000-0000-000000000001","transfer_to_account_id":"5a000000-0000-0000-0000-000000000002","amount":1000,"date":"2026-11-27"}');
BEGIN
  PERFORM pg_temp.eq(pg_temp.items(v), 'Monto Transferido=1000', 'own transfer: one item, no tax');
  PERFORM pg_temp.eq(pg_temp.bal('5a000000-0000-0000-0000-000000000002'), 1000::numeric, 'own transfer: destination credited');
  -- Edit the amount: items follow, no tax appears.
  PERFORM pg_temp.save(jsonb_build_object('id', v, 'type', 'transfer', 'account_id', '5a000000-0000-0000-0000-000000000001',
    'transfer_to_account_id', '5a000000-0000-0000-0000-000000000002', 'amount', 2000, 'date', '2026-11-27'));
  PERFORM pg_temp.eq(pg_temp.items(v), 'Monto Transferido=2000', 'edit own transfer: item rebuilt (B2)');
  PERFORM pg_temp.eq(pg_temp.bal('5a000000-0000-0000-0000-000000000002'), 2000::numeric, 'edit own transfer: destination follows');
END $$;

-- Card payment: taxed. B2 — editing it keeps (recomputes) the tax and both items.
DO $$
DECLARE
  main_before numeric := pg_temp.bal('5a000000-0000-0000-0000-000000000001');
  v uuid := pg_temp.save('{"type":"transfer","account_id":"5a000000-0000-0000-0000-000000000001","transfer_to_account_id":"5a000000-0000-0000-0000-000000000003","amount":1000,"date":"2026-11-27","description":"pago tarjeta"}');
BEGIN
  PERFORM pg_temp.eq((SELECT amount FROM public.transactions WHERE id = v), 1002.00::numeric, 'card payment: 0.20 % tax');
  PERFORM pg_temp.eq(pg_temp.items(v), 'Monto Transferido=1000 + Comisión DGII (0.20%)=2.00', 'card payment: two items');
  PERFORM pg_temp.save(jsonb_build_object('id', v, 'type', 'transfer', 'account_id', '5a000000-0000-0000-0000-000000000001',
    'transfer_to_account_id', '5a000000-0000-0000-0000-000000000003', 'amount', 2000, 'date', '2026-11-27', 'description', 'pago tarjeta'));
  PERFORM pg_temp.eq((SELECT amount FROM public.transactions WHERE id = v), 2004.00::numeric, 'B2 fixed: edited payment keeps the tax');
  PERFORM pg_temp.eq(pg_temp.items(v), 'Monto Transferido=2000 + Comisión DGII (0.20%)=4.00', 'B2 fixed: items rebuilt on edit');
  PERFORM pg_temp.eq(pg_temp.bal('5a000000-0000-0000-0000-000000000001'), main_before - 2004, 'B2 fixed: source pays amount + tax once');
  PERFORM pg_temp.eq(pg_temp.bal('5a000000-0000-0000-0000-000000000003'), -8000::numeric, 'B2 fixed: card receives the pre-tax amount');
  -- Saving again unchanged (e.g. only the note) must not tax the tax.
  PERFORM pg_temp.save(jsonb_build_object('id', v, 'type', 'transfer', 'account_id', '5a000000-0000-0000-0000-000000000001',
    'transfer_to_account_id', '5a000000-0000-0000-0000-000000000003', 'amount', 2000, 'date', '2026-11-27', 'description', 'pago tarjeta nov'));
  PERFORM pg_temp.eq((SELECT amount FROM public.transactions WHERE id = v), 2004.00::numeric, 're-saving does not tax the tax');
  -- Date before the change: 0.15 %.
  PERFORM pg_temp.save(jsonb_build_object('id', v, 'type', 'transfer', 'account_id', '5a000000-0000-0000-0000-000000000001',
    'transfer_to_account_id', '5a000000-0000-0000-0000-000000000003', 'amount', 2000, 'date', '2026-06-30'));
  PERFORM pg_temp.eq((SELECT amount FROM public.transactions WHERE id = v), 2003.00::numeric, 'moving the date re-applies the rule of that date');
  -- Becomes an expense: transfer items and destination go away.
  PERFORM pg_temp.save(jsonb_build_object('id', v, 'type', 'expense', 'account_id', '5a000000-0000-0000-0000-000000000001',
    'transfer_to_account_id', '5a000000-0000-0000-0000-000000000003', 'amount', 2000, 'date', '2026-06-30'));
  PERFORM pg_temp.eq((SELECT transfer_to_account_id FROM public.transactions WHERE id = v), NULL::uuid, 'type change: destination cleared');
  PERFORM pg_temp.eq(pg_temp.items(v), '', 'type change: automatic items removed');
  PERFORM pg_temp.eq(pg_temp.bal('5a000000-0000-0000-0000-000000000003'), -10000::numeric, 'type change: card back to its balance');
END $$;

-- Cross currency.
DO $$
BEGIN
  PERFORM pg_temp.save('{"type":"transfer","account_id":"5a000000-0000-0000-0000-000000000004","transfer_to_account_id":"5a000000-0000-0000-0000-000000000002","amount":100,"date":"2026-11-27"}');
  RAISE EXCEPTION 'FAIL cross-currency without target accepted';
EXCEPTION WHEN check_violation THEN RAISE NOTICE 'ok  cross-currency without a rate needs the destination amount';
END $$;
DO $$
DECLARE
  sav_before numeric := pg_temp.bal('5a000000-0000-0000-0000-000000000002');
  v uuid := pg_temp.save('{"type":"transfer","account_id":"5a000000-0000-0000-0000-000000000004","transfer_to_account_id":"5a000000-0000-0000-0000-000000000002","amount":100,"target_amount":6050,"exchange_rate":60.5,"date":"2026-11-27"}');
BEGIN
  PERFORM pg_temp.eq(pg_temp.bal('5a000000-0000-0000-0000-000000000004'), 900::numeric, 'cross-ccy own: USD pays 100');
  PERFORM pg_temp.eq(pg_temp.bal('5a000000-0000-0000-0000-000000000002') - sav_before, 6050::numeric, 'cross-ccy own: DOP gets 6050');
  PERFORM pg_temp.eq(pg_temp.items(v), 'Monto Transferido=100', 'cross-ccy own: item in source currency');
END $$;

-- ---------------------------------------------------------------- atomicity and ownership
DO $$
DECLARE n_before bigint := (SELECT count(*) FROM public.transactions);
BEGIN
  BEGIN
    PERFORM pg_temp.save('{"type":"expense","account_id":"5a000000-0000-0000-0000-000000000001","amount":50,"date":"2026-11-27","tag_ids":["5b000000-0000-0000-0000-000000000009"]}');
    RAISE EXCEPTION 'FAIL another user''s tag accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM pg_temp.eq((SELECT count(*) FROM public.transactions), n_before, 'atomic: a failing tag leaves no half-saved movement');
END $$;
DO $$
BEGIN
  PERFORM pg_temp.save('{"type":"expense","account_id":"5a000000-0000-0000-0000-000000000009","amount":50,"date":"2026-11-27"}');
  RAISE EXCEPTION 'FAIL wrote on another user''s account';
EXCEPTION WHEN no_data_found THEN RAISE NOTICE 'ok  cannot write on another user''s account';
END $$;
DO $$
BEGIN
  PERFORM pg_temp.save('{"type":"expense","account_id":"5a000000-0000-0000-0000-000000000001","amount":0,"date":"2026-11-27"}');
  RAISE EXCEPTION 'FAIL zero amount accepted';
EXCEPTION WHEN check_violation THEN RAISE NOTICE 'ok  amount must be positive';
END $$;

-- ---------------------------------------------------------------- delete
DO $$
DECLARE
  before numeric := pg_temp.bal('5a000000-0000-0000-0000-000000000001');
  card_before numeric := pg_temp.bal('5a000000-0000-0000-0000-000000000003');
  v uuid := pg_temp.save('{"type":"transfer","account_id":"5a000000-0000-0000-0000-000000000001","transfer_to_account_id":"5a000000-0000-0000-0000-000000000003","amount":500,"date":"2026-11-27","tag_ids":["5b000000-0000-0000-0000-000000000001"]}');
BEGIN
  PERFORM public.delete_transaction(v);
  PERFORM pg_temp.eq(pg_temp.bal('5a000000-0000-0000-0000-000000000001'), before, 'delete: source restored (tax included)');
  PERFORM pg_temp.eq(pg_temp.bal('5a000000-0000-0000-0000-000000000003'), card_before, 'delete: destination restored');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.transaction_items WHERE transaction_id = v) + (SELECT count(*) FROM public.transaction_tags WHERE transaction_id = v), 0::bigint, 'delete: items and tags gone');
END $$;
DO $$
BEGIN
  PERFORM public.delete_transaction('5a000000-0000-0000-0000-00000000dead');
  RAISE EXCEPTION 'FAIL deleting a missing movement succeeded';
EXCEPTION WHEN no_data_found THEN RAISE NOTICE 'ok  deleting a missing movement fails';
END $$;

-- ---------------------------------------------------------------- other writers unaffected
-- A plain INSERT (future email ingestion) still gets tax and items from the triggers.
DO $$
DECLARE v uuid;
BEGIN
  INSERT INTO public.transactions (user_id, account_id, type, amount, description, date)
  VALUES ('00000000-0000-0000-0000-0000000000a1', '5a000000-0000-0000-0000-000000000001', 'transfer', 1000, 'pago a Juan', '2026-11-27')
  RETURNING id INTO v;
  PERFORM pg_temp.eq((SELECT amount FROM public.transactions WHERE id = v), 1002.00::numeric, 'plain insert after save_transaction: still taxed by trigger');
  PERFORM pg_temp.eq(pg_temp.items(v), 'Monto Transferido=1000 + Comisión DGII (0.20%)=2.00', 'plain insert: items by trigger');
END $$;

-- ---------------------------------------------------------------- safety net
SELECT pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE abs(difference) > 0.001), 0::bigint,
  'every account still matches its history after all the edits');
RESET ROLE;

SET LOCAL ROLE anon;
DO $$
BEGIN
  PERFORM public.save_transaction('{}'::jsonb);
  RAISE EXCEPTION 'FAIL anon could call save_transaction';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  anon cannot call save_transaction';
END $$;
RESET ROLE;

ROLLBACK;
