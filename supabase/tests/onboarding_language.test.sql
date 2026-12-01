-- Tests for the language chosen at onboarding (i18n, doc 07 P6). Run against a LOCAL database:
--   docker exec -i supabase_db_ybank-v2 psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/onboarding_language.test.sql
-- Rolled back. Fictitious users.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

CREATE FUNCTION pg_temp.onboard(p_user uuid, p_language text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  PERFORM public.complete_onboarding(jsonb_build_object('full_name', 'Cliente Demo', 'currency', 'DOP', 'account_name', 'Nómina',
    'institution_id', (SELECT id FROM public.institutions WHERE name = 'Banco Popular'), 'initial_balance', 1000)
    || CASE WHEN p_language IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('language', p_language) END);
  RETURN (SELECT language FROM public.profiles WHERE id = p_user);
END $$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000e1', 'en@test.local'),
  ('00000000-0000-0000-0000-0000000000e2', 'es@test.local'),
  ('00000000-0000-0000-0000-0000000000e3', 'none@test.local'),
  ('00000000-0000-0000-0000-0000000000e4', 'bad@test.local');

DO $$ BEGIN
  PERFORM pg_temp.eq(pg_temp.onboard('00000000-0000-0000-0000-0000000000e1', 'en'), 'en', 'browsing in English: the profile keeps English');
  PERFORM pg_temp.eq(pg_temp.onboard('00000000-0000-0000-0000-0000000000e2', 'es'), 'es', 'Spanish kept');
  PERFORM pg_temp.eq(pg_temp.onboard('00000000-0000-0000-0000-0000000000e3', NULL), 'es', 'no language sent (old client): default');
  PERFORM pg_temp.eq(pg_temp.onboard('00000000-0000-0000-0000-0000000000e4', 'fr'), 'es', 'unsupported language ignored, onboarding not broken');
  PERFORM pg_temp.eq((SELECT onboarding_completed FROM public.profiles WHERE id = '00000000-0000-0000-0000-0000000000e4'), true,
                     'onboarding completed despite the unsupported language');
END $$;

ROLLBACK;
