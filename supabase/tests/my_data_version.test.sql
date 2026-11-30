-- Tests for my_data_version(): it moves on every change to the user's money data, including
-- deletes and server-side writes. Run against a LOCAL database:
--   docker exec -i supabase_db_ybank-v2 psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/my_data_version.test.sql
-- Rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

-- Sets every timestamp of both users back to 2026-01-01. set_updated_at would stamp now() over
-- the value, so it is off while aging (inside this rolled-back transaction only). The balance
-- trigger stays on: a timestamp-only update undoes and reapplies the same amount.
CREATE FUNCTION pg_temp.age_everything() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  ALTER TABLE public.accounts DISABLE TRIGGER trg_accounts_set_updated_at;
  ALTER TABLE public.transactions DISABLE TRIGGER trg_transactions_set_updated_at;
  UPDATE public.accounts SET updated_at = '2026-01-01'
  WHERE user_id IN ('00000000-0000-0000-0000-0000000000c9', '00000000-0000-0000-0000-0000000000d9');
  UPDATE public.transactions SET updated_at = '2026-01-01'
  WHERE user_id IN ('00000000-0000-0000-0000-0000000000c9', '00000000-0000-0000-0000-0000000000d9');
  ALTER TABLE public.accounts ENABLE TRIGGER trg_accounts_set_updated_at;
  ALTER TABLE public.transactions ENABLE TRIGGER trg_transactions_set_updated_at;
END $$;

CREATE FUNCTION pg_temp.as_user(p uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
$$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000c9', 'c9@test.local'),
  ('00000000-0000-0000-0000-0000000000d9', 'd9@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance) VALUES
  ('c9000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c9', 'Ahorro', 'savings', 'DOP', 1000, 1000),
  ('d9000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000d9', 'Otro', 'savings', 'DOP', 1000, 1000);

SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000000c9');
SET LOCAL ROLE authenticated;
CREATE TEMP TABLE v AS SELECT public.save_transaction('{"type":"income","account_id":"c9000000-0000-0000-0000-000000000001","amount":100,"date":"2026-11-30"}') AS tx;
RESET ROLE;
GRANT SELECT ON v TO PUBLIC;

-- Baseline.
SELECT pg_temp.age_everything();
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM pg_temp.eq(public.my_data_version(), '2026-01-01'::timestamptz, 'baseline');
END $$;
RESET ROLE;

-- A movement written by the server (ingestion path: service role acting as the user).
SET LOCAL ROLE service_role;
SELECT public.save_transaction('{"type":"expense","account_id":"c9000000-0000-0000-0000-000000000001","amount":10,"date":"2026-11-30"}');
RESET ROLE;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM pg_temp.eq(public.my_data_version() > '2026-01-01'::timestamptz, true, 'moves after a server-side movement');
END $$;
RESET ROLE;

-- A delete: no transaction row is left to carry a timestamp; the account's balance change does.
SELECT pg_temp.age_everything();
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM public.delete_transaction((SELECT tx FROM v));
  PERFORM pg_temp.eq(public.my_data_version() > '2026-01-01'::timestamptz, true, 'moves after a delete');
END $$;
RESET ROLE;

-- An edit that moves no balance (description only).
SELECT pg_temp.age_everything();
UPDATE public.transactions SET description = 'Otra descripción' WHERE user_id = '00000000-0000-0000-0000-0000000000c9';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM pg_temp.eq(public.my_data_version() > '2026-01-01'::timestamptz, true, 'moves after an edit without money');
END $$;
RESET ROLE;

-- Another user's changes do not move my version.
SELECT pg_temp.age_everything();
UPDATE public.accounts SET name = 'Otro renombrado' WHERE user_id = '00000000-0000-0000-0000-0000000000d9';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM pg_temp.eq(public.my_data_version(), '2026-01-01'::timestamptz, 'other users do not move my version');
END $$;
RESET ROLE;

SET LOCAL ROLE anon;
DO $$ BEGIN
  PERFORM public.my_data_version();
  RAISE EXCEPTION 'FAIL: anon could call it';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'ok  anonymous callers are refused';
END $$;
RESET ROLE;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint, 'every balance matches its history');
END $$;

ROLLBACK;
