-- Tests for accounts.include_in_net_worth. Run against a LOCAL database only:
--   docker exec -i supabase_db_ybank-v2 psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/account_include_in_net_worth.test.sql
-- Everything runs inside a transaction that is rolled back.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

CREATE FUNCTION pg_temp.fails(sql text, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sql;
  RAISE EXCEPTION 'FAIL %: expected an error', label;
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM LIKE 'FAIL %' THEN RAISE; END IF;
  RAISE NOTICE 'ok  % (%)', label, SQLERRM;
END $$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000c1', 'c1@test.local'),
  ('00000000-0000-0000-0000-0000000000c2', 'c2@test.local');

INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance) VALUES
  ('ac000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1', 'Certificado', 'investment', 'DOP', 50000, 50000),
  ('ac000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c2', 'Ahorro B', 'savings', 'DOP', 1000, 1000);

SELECT pg_temp.eq(
  (SELECT include_in_net_worth FROM public.accounts WHERE id = 'ac000000-0000-0000-0000-000000000001'),
  true,
  'new account defaults to included in net worth'
);

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

UPDATE public.accounts
  SET include_in_net_worth = false
  WHERE id = 'ac000000-0000-0000-0000-000000000001';

-- RLS prevents updating another user's account.
UPDATE public.accounts
  SET include_in_net_worth = false
  WHERE id = 'ac000000-0000-0000-0000-000000000002';

DO $$ BEGIN
  PERFORM pg_temp.eq(
    (SELECT include_in_net_worth FROM public.accounts WHERE id = 'ac000000-0000-0000-0000-000000000001'),
    false,
    'owner can exclude account from net worth'
  );
  PERFORM pg_temp.eq(
    (SELECT current_balance FROM public.accounts WHERE id = 'ac000000-0000-0000-0000-000000000001'),
    50000::numeric,
    'excluding from net worth preserves account balance'
  );
END $$;

SELECT pg_temp.fails(
  $$UPDATE public.accounts SET include_in_net_worth = NULL WHERE id = 'ac000000-0000-0000-0000-000000000001'$$,
  'include_in_net_worth cannot be null'
);

RESET ROLE;

SELECT pg_temp.eq(
  (SELECT include_in_net_worth FROM public.accounts WHERE id = 'ac000000-0000-0000-0000-000000000002'),
  true,
  'another user''s account remains untouched under RLS'
);

ROLLBACK;
