-- Tests for the theme ('system') and language preferences (doc 07, P4 and P6). Run against a
-- LOCAL database:
--   docker exec -i supabase_db_ybank-v2 psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/profile_theme_and_language.test.sql
-- Rolled back. Fictitious users.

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
  ('00000000-0000-0000-0000-0000000000e9', 'e9@test.local'),
  ('00000000-0000-0000-0000-0000000000f9', 'f9@test.local');
INSERT INTO public.profiles (id) VALUES ('00000000-0000-0000-0000-0000000000e9'), ('00000000-0000-0000-0000-0000000000f9')
ON CONFLICT (id) DO NOTHING;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT theme_preference || ' ' || language FROM public.profiles WHERE id = '00000000-0000-0000-0000-0000000000e9'),
                     'system es', 'a new profile follows the device and speaks Spanish');
  -- The card enum is untouched: 'system' is not a card text colour.
  PERFORM pg_temp.eq((SELECT string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
                      WHERE t.typname = 'custom_text_theme'), 'light,dark', 'card text enum unchanged');
END $$;

-- The owner changes their own preferences through the API role.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e9","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
UPDATE public.profiles SET theme_preference = 'dark', language = 'en' WHERE id = '00000000-0000-0000-0000-0000000000e9';
UPDATE public.profiles SET theme_preference = 'system' WHERE id = '00000000-0000-0000-0000-0000000000e9';
DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT theme_preference || ' ' || language FROM public.profiles WHERE id = '00000000-0000-0000-0000-0000000000e9'),
                     'system en', 'the owner saves "Automático" and English');
  -- Another user's profile is not reachable.
  UPDATE public.profiles SET language = 'en' WHERE id = '00000000-0000-0000-0000-0000000000f9';
END $$;
SELECT pg_temp.fails($$UPDATE public.profiles SET theme_preference = 'auto' WHERE id = '00000000-0000-0000-0000-0000000000e9'$$, 'unknown theme refused');
SELECT pg_temp.fails($$UPDATE public.profiles SET language = 'fr' WHERE id = '00000000-0000-0000-0000-0000000000e9'$$, 'unsupported language refused');
SELECT pg_temp.fails($$UPDATE public.profiles SET theme_preference = NULL WHERE id = '00000000-0000-0000-0000-0000000000e9'$$, 'theme cannot be empty');
RESET ROLE;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT language FROM public.profiles WHERE id = '00000000-0000-0000-0000-0000000000f9'), 'es', 'another user''s profile untouched');
END $$;

ROLLBACK;
