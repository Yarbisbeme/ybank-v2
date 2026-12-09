-- "Primeros pasos" ticked by hand (migration 20261209400000). Run against a LOCAL database only;
-- rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000b8', 'b8@test.local'),
  ('00000000-0000-0000-0000-0000000000b9', 'b9@test.local');

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b8","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE v_err text;
BEGIN
  PERFORM pg_temp.eq((SELECT marked FROM public.getting_started_progress()), '{}'::text[], 'M1 nothing ticked by hand yet');

  PERFORM public.set_getting_started_mark('emails', true);
  PERFORM public.set_getting_started_mark('emails', true);
  PERFORM public.set_getting_started_mark('style', true);
  PERFORM pg_temp.eq((SELECT marked FROM public.getting_started_progress()), '{emails,style}'::text[], 'M2 ticked once each, kept');
  PERFORM pg_temp.eq((SELECT emails FROM public.getting_started_progress()), false, 'M2 the real flag still says not done');

  PERFORM public.set_getting_started_mark('emails', false);
  PERFORM pg_temp.eq((SELECT marked FROM public.getting_started_progress()), '{style}'::text[], 'M3 unticked');

  BEGIN
    PERFORM public.set_getting_started_mark('rocket', true);
    v_err := 'accepted';
  EXCEPTION WHEN check_violation THEN v_err := 'refused';
  END;
  PERFORM pg_temp.eq(v_err, 'refused', 'M4 an unknown step is refused');
END $$;

-- Another person's list is theirs.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b9","role":"authenticated"}', true);
SELECT pg_temp.eq((SELECT marked FROM public.getting_started_progress()), '{}'::text[], 'M5 another person sees nothing of mine');

ROLLBACK;
