-- Idempotent creates with an id from the app (doc 01 §A.3). Scenarios C1-C6 there.
-- Run against a LOCAL database (npm run test:sql). Rolled back. Fictitious users and accounts.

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
CREATE FUNCTION pg_temp.bal(p_account uuid) RETURNS numeric LANGUAGE sql SECURITY DEFINER AS $$
  SELECT current_balance FROM public.accounts WHERE id = p_account
$$;
CREATE FUNCTION pg_temp.rows(p_id uuid) RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$
  SELECT count(*) FROM public.transactions WHERE id = p_id
$$;
CREATE FUNCTION pg_temp.items(p_id uuid) RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$
  SELECT count(*) FROM public.transaction_items WHERE transaction_id = p_id
$$;
GRANT EXECUTE ON FUNCTION pg_temp.eq(anyelement, anyelement, text), pg_temp.err(text), pg_temp.bal(uuid), pg_temp.rows(uuid), pg_temp.items(uuid) TO authenticated;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000b8', 'b8@test.local'),
  ('00000000-0000-0000-0000-0000000000b9', 'b9@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, credit_limit, initial_balance, current_balance) VALUES
  ('b8000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000b8', 'Ahorro', 'savings', 'DOP', NULL, 10000, 10000),
  ('b8000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000b8', 'Corriente', 'checking', 'DOP', NULL, 0, 0),
  ('b9000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000b9', 'Ajena', 'savings', 'DOP', NULL, 500, 500);

-- The other person's movement, with an id the first user will try to reuse.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b9","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT public.save_transaction('{"client_id":"b9000000-0000-0000-0000-0000000000aa","type":"expense","account_id":"b9000000-0000-0000-0000-000000000001","amount":50,"date":"2026-12-01"}');
RESET ROLE;

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b8","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE v uuid;
BEGIN
  -- C1. A new movement with the app's id is created with that id.
  v := public.save_transaction('{"client_id":"b8000000-0000-0000-0000-0000000000c1","type":"expense","account_id":"b8000000-0000-0000-0000-000000000001","amount":100,"date":"2026-12-01"}');
  PERFORM pg_temp.eq(v, 'b8000000-0000-0000-0000-0000000000c1'::uuid, 'C1 created with the app''s id');
  PERFORM pg_temp.eq(pg_temp.bal('b8000000-0000-0000-0000-000000000001'), 9900::numeric, 'C1 balance moves once');

  -- C2. The same save arrives again (the first answer was lost): the same movement, nothing else.
  v := public.save_transaction('{"client_id":"b8000000-0000-0000-0000-0000000000c1","type":"expense","account_id":"b8000000-0000-0000-0000-000000000001","amount":100,"date":"2026-12-01"}');
  PERFORM pg_temp.eq(v, 'b8000000-0000-0000-0000-0000000000c1'::uuid, 'C2 the retry returns the same movement');
  PERFORM pg_temp.eq(pg_temp.rows(v), 1::bigint, 'C2 no second movement');
  PERFORM pg_temp.eq(pg_temp.bal('b8000000-0000-0000-0000-000000000001'), 9900::numeric, 'C2 balance unchanged');

  -- C3. A transfer retried: its automatic items are not duplicated.
  v := public.save_transaction('{"client_id":"b8000000-0000-0000-0000-0000000000c3","type":"transfer","account_id":"b8000000-0000-0000-0000-000000000001","transfer_to_account_id":"b8000000-0000-0000-0000-000000000002","amount":300,"date":"2026-12-01"}');
  PERFORM public.save_transaction('{"client_id":"b8000000-0000-0000-0000-0000000000c3","type":"transfer","account_id":"b8000000-0000-0000-0000-000000000001","transfer_to_account_id":"b8000000-0000-0000-0000-000000000002","amount":300,"date":"2026-12-01"}');
  PERFORM pg_temp.eq(pg_temp.items(v), 1::bigint, 'C3 items once');
  PERFORM pg_temp.eq(pg_temp.bal('b8000000-0000-0000-0000-000000000002'), 300::numeric, 'C3 destination credited once');

  -- C4. Editing keeps working with 'id' (unchanged contract).
  PERFORM public.save_transaction('{"id":"b8000000-0000-0000-0000-0000000000c1","type":"expense","account_id":"b8000000-0000-0000-0000-000000000001","amount":150,"date":"2026-12-01"}');
  PERFORM pg_temp.eq(pg_temp.bal('b8000000-0000-0000-0000-000000000001'), 9550::numeric, 'C4 edit by id moves the balance');

  -- C5. Someone else's id is refused and touches nothing.
  PERFORM pg_temp.eq(pg_temp.err($q$SELECT public.save_transaction('{"client_id":"b9000000-0000-0000-0000-0000000000aa","type":"expense","account_id":"b8000000-0000-0000-0000-000000000001","amount":1,"date":"2026-12-01"}')$q$),
                     'ybank.client_id_taken', 'C5 another person''s id is refused');
  PERFORM pg_temp.eq(pg_temp.bal('b9000000-0000-0000-0000-000000000001'), 450::numeric, 'C5 their balance untouched');
  PERFORM pg_temp.eq(pg_temp.bal('b8000000-0000-0000-0000-000000000001'), 9550::numeric, 'C5 mine untouched');

  -- C6. Malformed ids, or both keys at once, are refused.
  PERFORM pg_temp.eq(pg_temp.err($q$SELECT public.save_transaction('{"client_id":"not-a-uuid","type":"expense","account_id":"b8000000-0000-0000-0000-000000000001","amount":1,"date":"2026-12-01"}')$q$),
                     'ybank.invalid_client_id', 'C6 malformed client_id');
  PERFORM pg_temp.eq(pg_temp.err($q$SELECT public.save_transaction('{"id":"b8000000-0000-0000-0000-0000000000c1","client_id":"b8000000-0000-0000-0000-0000000000c9","type":"expense","account_id":"b8000000-0000-0000-0000-000000000001","amount":1,"date":"2026-12-01"}')$q$),
                     'ybank.client_id_with_id', 'C6 id and client_id together');

  -- Without client_id, a create still gets a server id (existing clients).
  v := public.save_transaction('{"type":"expense","account_id":"b8000000-0000-0000-0000-000000000001","amount":50,"date":"2026-12-01"}');
  PERFORM pg_temp.eq(v IS NOT NULL, true, 'old clients still create');
END $$;
RESET ROLE;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint, 'every balance matches its history');
END $$;

ROLLBACK;
