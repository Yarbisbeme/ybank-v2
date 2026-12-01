-- Tests for the error keys (i18n): every error a public function raises has a stable key, its
-- parameters and a Spanish fallback. Run against a LOCAL database:
--   docker exec -i supabase_db_ybank-v2 psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/error_keys.test.sql
-- Rolled back.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

-- Guard: no public function may raise a bare message (a new one must go through app_error).
DO $$ BEGIN
  PERFORM pg_temp.eq(
    (SELECT string_agg(p.proname, ', ' ORDER BY p.proname)
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.prokind = 'f' AND p.proname <> 'app_error'
       AND pg_get_functiondef(p.oid) ~ 'RAISE\s+EXCEPTION'),
    NULL::text, 'no public function raises without a key');
  PERFORM pg_temp.eq(
    (SELECT count(*) FROM (
       SELECT (regexp_matches(pg_get_functiondef(p.oid), 'app_error\(''([^'']*)''', 'g'))[1] AS k
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public') keys
     WHERE k !~ '^ybank\.[a-z0-9_]+$'),
    0::bigint, 'every key is ybank.<snake_case>');
END $$;

-- What a caller receives: key, SQLSTATE kept, parameters, Spanish fallback.
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000ab', 'ab@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance, last_4_digits) VALUES
  ('ab000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000ab', 'Uno', 'savings', 'DOP', 0, 0, '1111'),
  ('ab000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000ab', 'Dos', 'savings', 'DOP', 0, 0, '2222');
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000ab","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE m text; s text; d text; h text;
BEGIN
  BEGIN
    PERFORM public.add_account_digits('ab000000-0000-0000-0000-000000000002', '1111');
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS m = MESSAGE_TEXT, s = RETURNED_SQLSTATE, d = PG_EXCEPTION_DETAIL, h = PG_EXCEPTION_HINT;
  END;
  PERFORM pg_temp.eq(m, 'ybank.account_digits_taken', 'message is the key');
  PERFORM pg_temp.eq(s, '23505', 'SQLSTATE kept (callers catching by condition still work)');
  PERFORM pg_temp.eq(d::jsonb, '{"last4": "1111"}'::jsonb, 'parameters named like the catalog placeholders');
  PERFORM pg_temp.eq(h, 'Otra cuenta en esa moneda ya termina en 1111', 'Spanish fallback with the value');

  -- A function that runs with the user's rights (save_transaction) can raise through app_error.
  BEGIN
    PERFORM public.save_transaction('{"type":"expense","account_id":"ab000000-0000-0000-0000-000000000001","amount":0}');
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS m = MESSAGE_TEXT, h = PG_EXCEPTION_HINT;
  END;
  PERFORM pg_temp.eq(m || ' / ' || h, 'ybank.amount_must_be_positive / El monto debe ser mayor que 0', 'user-rights function raises its key');
END $$;
RESET ROLE;

DO $$ BEGIN
  PERFORM pg_temp.eq(public.ingest_reason_code('unknown sender demo-bank.test'), 'unknown_sender', 'parser reason mapped to a code');
  PERFORM pg_temp.eq(public.ingest_reason_params('unknown sender demo-bank.test'), '{"domain": "demo-bank.test"}'::jsonb, 'with its parameter');
  PERFORM pg_temp.eq(public.ingest_reason_code('declined'), 'declined', 'codes stay codes');
END $$;

ROLLBACK;
