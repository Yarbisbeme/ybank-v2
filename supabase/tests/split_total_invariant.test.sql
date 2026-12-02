-- The items of a movement always add up to its amount (20261202120000_split_total_invariant.sql).
-- Scenarios ST1-ST6. Run against a LOCAL database (npm run test:sql). Rolled back. Fictitious data.
-- SET CONSTRAINTS ALL IMMEDIATE runs the deferred check, as the end of a request would.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;
-- Runs a statement as one request; returns its error code (NULL when accepted).
CREATE FUNCTION pg_temp.request(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_detail text;
BEGIN
  EXECUTE p_sql;
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;
  RETURN NULL;
EXCEPTION WHEN others THEN
  GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
  RETURN coalesce(CASE WHEN v_detail LIKE '{%' THEN v_detail::jsonb->>'code' END, SQLERRM);
END $$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000ab', 'ab@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance) VALUES
  ('ab000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000ab', 'Ahorro', 'savings', 'DOP', 1000, 1000);

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000ab","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE v uuid; a uuid; b uuid;
BEGIN
  -- ST1. save_transaction keeps working: a split, its edit, and a third-party transfer with its tax.
  v := public.save_transaction('{"type":"expense","account_id":"ab000000-0000-0000-0000-000000000001","amount":100,"date":"2026-12-01",
    "items":[{"name":"A","unit_price":60},{"name":"B","unit_price":40}]}');
  PERFORM pg_temp.eq(pg_temp.request(format($q$SELECT public.save_transaction('{"id":"%s","type":"expense","account_id":"ab000000-0000-0000-0000-000000000001","amount":120,"date":"2026-12-01","items":[{"name":"A","unit_price":70},{"name":"B","unit_price":50}]}')$q$, v)),
                     NULL::text, 'ST1 a split and its edit through save_transaction');
  PERFORM pg_temp.eq(pg_temp.request($q$SELECT public.save_transaction('{"type":"transfer","account_id":"ab000000-0000-0000-0000-000000000001","amount":200,"date":"2026-12-01"}')$q$),
                     NULL::text, 'ST1 a transfer with its tax item');

  SELECT id INTO a FROM public.transaction_items WHERE transaction_id = v AND name = 'A';
  SELECT id INTO b FROM public.transaction_items WHERE transaction_id = v AND name = 'B';

  -- ST2. One item changed directly: the split would not add up.
  PERFORM pg_temp.eq(pg_temp.request(format('UPDATE public.transaction_items SET unit_price = 90 WHERE id = %L', a)),
                     'ybank.split_total_mismatch', 'ST2 direct change refused');
  PERFORM pg_temp.eq((SELECT unit_price FROM public.transaction_items WHERE id = a), 70::numeric, 'ST2 item untouched');

  -- ST3. Two items changed together, still adding up.
  PERFORM pg_temp.eq(pg_temp.request(format('UPDATE public.transaction_items SET unit_price = CASE WHEN id = %L THEN 90 ELSE 30 END WHERE transaction_id = %L', a, v)),
                     NULL::text, 'ST3 both together accepted');

  -- ST4. Name and category are free; adding or removing a single item is not.
  PERFORM pg_temp.eq(pg_temp.request(format($q$UPDATE public.transaction_items SET name = 'Otro' WHERE id = %L$q$, a)), NULL::text, 'ST4 renaming accepted');
  PERFORM pg_temp.eq(pg_temp.request(format('DELETE FROM public.transaction_items WHERE id = %L', b)), 'ybank.split_total_mismatch', 'ST4 removing one item refused');
  PERFORM pg_temp.eq(pg_temp.request(format($q$INSERT INTO public.transaction_items (transaction_id, name, quantity, unit_price) VALUES (%L, 'C', 1, 5)$q$, v)),
                     'ybank.split_total_mismatch', 'ST4 adding one item refused');

  -- ST5. The amount changed directly, without its items.
  PERFORM pg_temp.eq(pg_temp.request(format('UPDATE public.transactions SET amount = 500 WHERE id = %L', v)), 'ybank.split_total_mismatch', 'ST5 amount without its items refused');

  -- ST6. Removing the whole split, or deleting the movement, is fine.
  PERFORM pg_temp.eq(pg_temp.request(format('DELETE FROM public.transaction_items WHERE transaction_id = %L', v)), NULL::text, 'ST6 no split at all');
  PERFORM pg_temp.eq(pg_temp.request(format('SELECT public.delete_transaction(%L)', v)), NULL::text, 'ST6 movement deleted');
END $$;
RESET ROLE;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint, 'every balance matches its history');
END $$;

ROLLBACK;
