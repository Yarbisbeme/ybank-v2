-- Tests for T3: cash payments are not taxed (docs/arquitectura/09 §8). Run against a LOCAL database:
--   docker exec -i supabase_db_ybank-v2 psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/cash_card_payments.test.sql
-- Everything runs inside a transaction that is rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

CREATE FUNCTION pg_temp.tx(p_id uuid) RETURNS text LANGUAGE sql AS $$
  SELECT t.transfer_kind || ' ' || t.amount || ' items=' ||
         (SELECT string_agg(i.name || '=' || i.unit_price, ' + ' ORDER BY i.tax_rule_id NULLS FIRST) FROM public.transaction_items i WHERE i.transaction_id = t.id)
  FROM public.transactions t WHERE t.id = p_id
$$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000a1', 'a@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, credit_limit, initial_balance, current_balance) VALUES
  ('cd000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'Banco', 'savings', 'DOP', NULL, 50000, 50000),
  ('cd000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a1', 'Efectivo', 'cash', 'DOP', NULL, 8000, 8000),
  ('cd000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000a1', 'Visa', 'credit_card', 'DOP', 30000, -9000, -9000);

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

-- Paying the card in cash at the branch: no tax.
DO $$
DECLARE v uuid := public.save_transaction('{"type":"transfer","account_id":"cd000000-0000-0000-0000-000000000002","transfer_to_account_id":"cd000000-0000-0000-0000-000000000003","amount":5000,"date":"2026-11-28"}');
BEGIN
  PERFORM pg_temp.eq(pg_temp.tx(v), 'cash_deposit 5000 items=Monto Transferido=5000', 'card paid in cash: no DGII tax, no DGII item');
  PERFORM pg_temp.eq((SELECT current_balance FROM public.accounts WHERE id = 'cd000000-0000-0000-0000-000000000002'), 3000::numeric, 'cash pays exactly the amount');
  PERFORM pg_temp.eq((SELECT current_balance FROM public.accounts WHERE id = 'cd000000-0000-0000-0000-000000000003'), -4000::numeric, 'card receives the amount');
END $$;

-- The same payment from a bank account is still taxed (débito a cuenta).
DO $$
DECLARE v uuid := public.save_transaction('{"type":"transfer","account_id":"cd000000-0000-0000-0000-000000000001","transfer_to_account_id":"cd000000-0000-0000-0000-000000000003","amount":1000,"date":"2026-11-28"}');
BEGIN
  PERFORM pg_temp.eq(pg_temp.tx(v), 'own_credit_card_payment 1002.00 items=Monto Transferido=1000 + Comisión DGII (0.20%)=2.00', 'card paid from the bank: taxed 0.20 %');
END $$;

-- Plain inserts (future email ingestion) follow the same rule.
DO $$
DECLARE v uuid;
BEGIN
  INSERT INTO public.transactions (user_id, account_id, transfer_to_account_id, type, amount, description, date)
  VALUES ('00000000-0000-0000-0000-0000000000a1', 'cd000000-0000-0000-0000-000000000002', 'cd000000-0000-0000-0000-000000000003', 'payment', 500, 'pago en caja', '2026-11-28')
  RETURNING id INTO v;
  PERFORM pg_temp.eq(pg_temp.tx(v), 'cash_deposit 500 items=Monto Transferido=500', 'plain insert from cash: not taxed either');
END $$;

-- Handing cash to someone else is not a bank transfer: not taxed.
DO $$
DECLARE v uuid := public.save_transaction('{"type":"transfer","account_id":"cd000000-0000-0000-0000-000000000002","amount":200,"date":"2026-11-28"}');
BEGIN
  PERFORM pg_temp.eq(pg_temp.tx(v), 'cash_deposit 200 items=Monto Transferido=200', 'cash to a third party: not taxed');
END $$;

-- Editing a bank payment into a cash payment drops the tax (B2 path keeps working).
DO $$
DECLARE v uuid := public.save_transaction('{"type":"transfer","account_id":"cd000000-0000-0000-0000-000000000001","transfer_to_account_id":"cd000000-0000-0000-0000-000000000003","amount":300,"date":"2026-11-28"}');
BEGIN
  PERFORM public.save_transaction(jsonb_build_object('id', v, 'type', 'transfer', 'account_id', 'cd000000-0000-0000-0000-000000000002',
    'transfer_to_account_id', 'cd000000-0000-0000-0000-000000000003', 'amount', 300, 'date', '2026-11-28'));
  PERFORM pg_temp.eq(pg_temp.tx(v), 'cash_deposit 300 items=Monto Transferido=300', 'switching the source to cash removes the tax');
END $$;

SELECT pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE abs(difference) > 0.005), 0::bigint, 'every account still matches its history');
RESET ROLE;
ROLLBACK;
