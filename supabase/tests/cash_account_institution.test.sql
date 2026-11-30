-- Tests for D1: the default cash account of a new profile (doc 07). Run against a LOCAL database:
--   docker exec -i supabase_db_ybank-v2 psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/cash_account_institution.test.sql
-- Rolled back. Fictitious users.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

CREATE FUNCTION pg_temp.new_user(p uuid) RETURNS void LANGUAGE sql AS $$
  INSERT INTO auth.users (id, email) VALUES (p, p::text || '@test.local');
  INSERT INTO public.profiles (id) VALUES (p) ON CONFLICT (id) DO NOTHING;
$$;

CREATE FUNCTION pg_temp.cash(p uuid) RETURNS text LANGUAGE sql AS $$
  SELECT count(*) || ' ' || coalesce(min(i.name), '(sin institución)') || ' ' || min(a.current_balance)
  FROM public.accounts a LEFT JOIN public.institutions i ON i.id = a.institution_id
  WHERE a.user_id = p AND a.type = 'cash' AND a.name = 'Efectivo'
$$;

-- Seeded institution: found by its id (as before), now also by name.
SELECT pg_temp.new_user('00000000-0000-0000-0000-0000000000d1');
SELECT pg_temp.eq(pg_temp.cash('00000000-0000-0000-0000-0000000000d1'), '1 Efectivo / Cartera 0', 'new profile gets one cash account in Efectivo / Cartera');

-- An environment where the cash institution has another id: found by name.
UPDATE public.accounts SET institution_id = NULL WHERE institution_id = '82467063-0b53-4fb1-961c-04d34c9fa535';
UPDATE public.institutions SET id = '82467063-0000-0000-0000-00000000d1d1' WHERE id = '82467063-0b53-4fb1-961c-04d34c9fa535';
SELECT pg_temp.new_user('00000000-0000-0000-0000-0000000000d2');
SELECT pg_temp.eq(pg_temp.cash('00000000-0000-0000-0000-0000000000d2'), '1 Efectivo / Cartera 0', 'different id: found by name');

-- No cash institution at all: the account is still created and sign-up does not fail.
UPDATE public.accounts SET institution_id = NULL WHERE institution_id = '82467063-0000-0000-0000-00000000d1d1';
DELETE FROM public.institutions WHERE id = '82467063-0000-0000-0000-00000000d1d1';
SELECT pg_temp.new_user('00000000-0000-0000-0000-0000000000d3');
SELECT pg_temp.eq(pg_temp.cash('00000000-0000-0000-0000-0000000000d3'), '1 (sin institución) 0', 'no cash institution: account without institution, sign-up still works');

ROLLBACK;
