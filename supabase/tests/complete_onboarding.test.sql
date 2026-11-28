-- Tests for complete_onboarding() (Phase 2.4). Run against a LOCAL database only:
--   docker exec -i supabase_db_ybank-v2 psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/complete_onboarding.test.sql
-- Everything runs inside a transaction that is rolled back.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

-- New users get a profile and the default "Efectivo" account from the sign-up triggers.
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000a1', 'a@test.local');

CREATE FUNCTION pg_temp.accounts() RETURNS bigint LANGUAGE sql AS
  $$ SELECT count(*) FROM public.accounts WHERE user_id = '00000000-0000-0000-0000-0000000000a1' $$;
CREATE TEMP TABLE start AS SELECT pg_temp.accounts() AS n;
GRANT SELECT ON start TO authenticated;

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

-- A failing attempt (no institution) leaves nothing behind: the A4 bug.
DO $$
BEGIN
  PERFORM public.complete_onboarding('{"full_name":"Ana","currency":"DOP","account_name":"Nómina","initial_balance":25000}');
  RAISE EXCEPTION 'FAIL onboarding without institution accepted';
EXCEPTION WHEN check_violation THEN RAISE NOTICE 'ok  invalid attempt rejected';
END $$;
SELECT pg_temp.eq(pg_temp.accounts(), (SELECT n FROM start), 'failed attempt created no account');
SELECT pg_temp.eq((SELECT onboarding_completed FROM public.profiles), false, 'failed attempt did not complete the profile');

-- The real attempt: account + profile together.
CREATE TEMP TABLE first_call AS
SELECT public.complete_onboarding(jsonb_build_object(
  'full_name', '  Ana Pérez ', 'currency', 'USD', 'account_name', 'Nómina',
  'institution_id', (SELECT id FROM public.institutions WHERE name = 'Banco Popular'), 'initial_balance', 25000)) AS account_id;

SELECT pg_temp.eq(pg_temp.accounts(), (SELECT n FROM start) + 1, 'one main account created');
SELECT pg_temp.eq((SELECT name || ' ' || type || ' ' || currency || ' ' || current_balance || '/' || initial_balance FROM public.accounts WHERE id = (SELECT account_id FROM first_call)),
                  'Nómina savings USD 25000/25000', 'main account with its opening balance');
SELECT pg_temp.eq((SELECT full_name || ' ' || currency_preference || ' ' || onboarding_completed FROM public.profiles), 'Ana Pérez USD true', 'profile completed');
SELECT pg_temp.eq((SELECT primary_account_id FROM public.profiles), (SELECT account_id FROM first_call), 'main account is the primary one');

-- Retry (reply lost, double click): no second account, same id back.
SELECT pg_temp.eq(public.complete_onboarding(jsonb_build_object(
  'full_name', 'Ana', 'currency', 'DOP', 'account_name', 'Otra',
  'institution_id', (SELECT id FROM public.institutions WHERE name = 'Banco Popular'), 'initial_balance', 1)),
  (SELECT account_id FROM first_call), 'retry returns the existing primary account');
SELECT pg_temp.eq(pg_temp.accounts(), (SELECT n FROM start) + 1, 'retry created no duplicate account (A4)');
SELECT pg_temp.eq((SELECT currency_preference::text FROM public.profiles), 'USD', 'retry did not overwrite the profile');
RESET ROLE;

-- Cash needs no institution; cards are not allowed at this step.
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000c3', 'c@test.local');
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM public.complete_onboarding('{"full_name":"Carla","account_name":"Visa","account_type":"credit_card","institution_id":null}');
  RAISE EXCEPTION 'FAIL credit card accepted at onboarding';
EXCEPTION WHEN check_violation THEN RAISE NOTICE 'ok  credit cards are added later from Cuentas';
END $$;
SELECT public.complete_onboarding('{"full_name":"Carla","account_name":"Billetera","account_type":"cash","initial_balance":500}') IS NOT NULL;
SELECT pg_temp.eq((SELECT onboarding_completed FROM public.profiles), true, 'cash main account needs no institution');
RESET ROLE;

SET LOCAL ROLE anon;
DO $$
BEGIN
  PERFORM public.complete_onboarding('{}'::jsonb);
  RAISE EXCEPTION 'FAIL anon could call complete_onboarding';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  anon cannot call complete_onboarding';
END $$;
RESET ROLE;

ROLLBACK;
