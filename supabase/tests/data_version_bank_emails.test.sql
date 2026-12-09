-- my_data_version() moves when a bank email arrives or is processed, even when it records nothing
-- (migration 20261209300000). Run against a LOCAL database only; rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

CREATE FUNCTION pg_temp.version_of(p uuid) RETURNS timestamptz LANGUAGE plpgsql AS $$
DECLARE v timestamptz;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v := public.my_data_version();
  RESET ROLE;
  RETURN v;
END $$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000e7', 'e7@test.local'),
  ('00000000-0000-0000-0000-0000000000e8', 'e8@test.local');

SELECT pg_temp.eq(coalesce(pg_temp.version_of('00000000-0000-0000-0000-0000000000e7'), '-infinity') < '2030-01-01'::timestamptz, true, 'V1 baseline: before the email');

-- (Times in the future, so nothing else of the person can be newer.)
-- Gmail's forwarding confirmation arrives (queued), then is processed (ignored): it records nothing.
INSERT INTO public.inbound_emails (id, user_id, dedupe_key, status, received_at)
VALUES ('e7000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e7', 'gmail-confirm', 'queued', '2030-01-01 12:00');
SELECT pg_temp.eq(pg_temp.version_of('00000000-0000-0000-0000-0000000000e7'), '2030-01-01 12:00'::timestamptz, 'V2 an arriving email moves it');
UPDATE public.inbound_emails SET status = 'ignored', reason = 'gmail_forwarding_confirmation', processed_at = '2030-01-01 12:00:20'
WHERE id = 'e7000000-0000-0000-0000-000000000001';
SELECT pg_temp.eq(pg_temp.version_of('00000000-0000-0000-0000-0000000000e7'), '2030-01-01 12:00:20'::timestamptz, 'V3 and so does its processing');

-- Someone else's email does not move mine.
SELECT pg_temp.eq(pg_temp.version_of('00000000-0000-0000-0000-0000000000e8') IS DISTINCT FROM '2030-01-01 12:00:20'::timestamptz, true, 'V4 another person''s email does not');

ROLLBACK;
