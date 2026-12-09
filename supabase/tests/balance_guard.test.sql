-- guard_account_balances: a client may never write an account's balances directly; balances move
-- only through movements (triggers) and the balance RPCs. Until now balance_check only disabled
-- this trigger to simulate the old bug; nothing asserted that it actually refuses the write.
-- Run against a LOCAL database only:
--   docker exec -i supabase_db_ybank-v2 psql -U postgres -v ON_ERROR_STOP=1 -qtA < supabase/tests/balance_guard.test.sql
-- Everything runs inside a transaction that is rolled back.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

-- Runs a statement that must be refused with this SQLSTATE and ybank.* error key.
CREATE FUNCTION pg_temp.rejects(stmt text, sqlstate text, code text, label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_state text;
  v_detail text;
BEGIN
  BEGIN
    EXECUTE stmt;
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_detail = PG_EXCEPTION_DETAIL;
    IF v_state = sqlstate AND v_detail::jsonb->>'code' = code THEN
      RAISE NOTICE 'ok  % (% / %)', label, v_state, code;
      RETURN;
    END IF;
    RAISE EXCEPTION 'FAIL %: expected % / %, got % / %', label, sqlstate, code, v_state, v_detail;
  END;
  RAISE EXCEPTION 'FAIL %: statement was accepted', label;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.eq(anyelement, anyelement, text) TO authenticated;
GRANT EXECUTE ON FUNCTION pg_temp.rejects(text, text, text, text) TO authenticated;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000e1', 'guard@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance) VALUES
  ('e1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e1', 'Ahorros', 'savings', 'DOP', 1000, 1000);

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

-- Refused: a direct write to either balance column.
SELECT pg_temp.rejects($q$UPDATE public.accounts SET current_balance = 999999 WHERE id = 'e1000000-0000-0000-0000-000000000001'$q$,
  '42501', 'ybank.balance_change_not_allowed', 'guard: direct current_balance write is refused');
SELECT pg_temp.rejects($q$UPDATE public.accounts SET initial_balance = 5 WHERE id = 'e1000000-0000-0000-0000-000000000001'$q$,
  '42501', 'ybank.balance_change_not_allowed', 'guard: direct initial_balance write is refused');
SELECT pg_temp.eq((SELECT current_balance FROM public.accounts WHERE id = 'e1000000-0000-0000-0000-000000000001'), 1000::numeric,
  'guard: the refused write left the balance untouched');

-- Allowed: other columns, and writes that leave the balances as they are.
UPDATE public.accounts SET name = 'Ahorros nuevo' WHERE id = 'e1000000-0000-0000-0000-000000000001';
SELECT pg_temp.eq((SELECT name FROM public.accounts WHERE id = 'e1000000-0000-0000-0000-000000000001'), 'Ahorros nuevo',
  'guard: renaming the account is allowed');
UPDATE public.accounts SET current_balance = 1000 WHERE id = 'e1000000-0000-0000-0000-000000000001';
-- Reaching this line means the statement was not refused.
SELECT pg_temp.eq((SELECT current_balance FROM public.accounts WHERE id = 'e1000000-0000-0000-0000-000000000001'), 1000::numeric,
  'guard: writing the same balance back is not a change, so it is allowed');

-- Allowed: a movement moves the balance (the trigger's own UPDATE runs one level down).
SELECT public.save_transaction('{"client_id":"e1000000-0000-0000-0000-0000000000a1","type":"expense","account_id":"e1000000-0000-0000-0000-000000000001","amount":250,"date":"2026-11-10"}');
SELECT pg_temp.eq((SELECT current_balance FROM public.accounts WHERE id = 'e1000000-0000-0000-0000-000000000001'), 750::numeric,
  'guard: a movement still moves the balance');

-- Allowed: the balance RPC (the sanctioned way to set a balance by hand).
DO $$ DECLARE v uuid := public.set_account_balance('e1000000-0000-0000-0000-000000000001', 600); BEGIN END $$;
SELECT pg_temp.eq((SELECT current_balance FROM public.accounts WHERE id = 'e1000000-0000-0000-0000-000000000001'), 600::numeric,
  'guard: set_account_balance still sets the balance');

-- Allowed: the server itself (not a client role), e.g. migrations and service jobs.
RESET ROLE;
UPDATE public.accounts SET initial_balance = 1000 WHERE id = 'e1000000-0000-0000-0000-000000000001';
SELECT pg_temp.eq((SELECT initial_balance FROM public.accounts WHERE id = 'e1000000-0000-0000-0000-000000000001'), 1000::numeric,
  'guard: the database owner may write balances (not a client)');

ROLLBACK;
