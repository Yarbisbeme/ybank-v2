-- Direct tests for small helpers: account_family, day_in_month, is_usable_category, owns_transaction,
-- ingest_find_bank_account. Run against a LOCAL database only:
--   docker exec -i supabase_db_ybank-v2 psql -U postgres -v ON_ERROR_STOP=1 -qtA < supabase/tests/misc_helpers.test.sql
-- Everything runs inside a transaction that is rolled back.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.eq(anyelement, anyelement, text) TO authenticated;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000d1', 'd1@test.local'),
  ('00000000-0000-0000-0000-0000000000d2', 'd2@test.local');

INSERT INTO public.institutions (id, name, bank_code) VALUES
  ('d0000000-0000-0000-0000-0000000000a1', 'Banco Test Uno', 'tst-uno'),
  ('d0000000-0000-0000-0000-0000000000a2', 'Banco Test Dos', 'tst-dos');

INSERT INTO public.accounts (id, user_id, name, type, currency, credit_limit, initial_balance, current_balance, linked_card_id, institution_id) VALUES
  ('d1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000d1', 'Solo', 'savings', 'DOP', NULL, 0, 0, NULL, NULL),
  ('d1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000d1', 'Visa', 'credit_card', 'DOP', 10000, 0, 0, NULL, NULL),
  ('d1000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000d1', 'Visa USD', 'credit_card', 'USD', NULL, 0, 0, 'd1000000-0000-0000-0000-000000000002', NULL),
  ('d1000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000d1', 'Uno DOP', 'checking', 'DOP', NULL, 0, 0, NULL, 'd0000000-0000-0000-0000-0000000000a1'),
  ('d1000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000d1', 'Uno USD', 'savings', 'USD', NULL, 0, 0, NULL, 'd0000000-0000-0000-0000-0000000000a1'),
  ('d2000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000d2', 'Ajena Dos', 'checking', 'DOP', NULL, 0, 0, NULL, 'd0000000-0000-0000-0000-0000000000a2'),
  ('d2000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000d2', 'Ajena Visa', 'credit_card', 'DOP', 5000, 0, 0, NULL, NULL),
  ('d2000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000d2', 'Ajena Visa USD', 'credit_card', 'USD', NULL, 0, 0, 'd2000000-0000-0000-0000-000000000002', NULL);

INSERT INTO public.categories (id, user_id, name, type) VALUES
  ('d3000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000d1', 'Propia', 'expense'),
  ('d3000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000d2', 'Ajena', 'expense');

INSERT INTO public.transactions (id, user_id, account_id, type, amount, description, date) VALUES
  ('d4000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000d1', 'd1000000-0000-0000-0000-000000000001', 'expense', 10, 'propia', '2026-11-10'),
  ('d4000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000d2', 'd2000000-0000-0000-0000-000000000001', 'expense', 10, 'ajena', '2026-11-10');

-- ---------------------------------------------------------------- day_in_month (pure)
SELECT pg_temp.eq(public.day_in_month('2026-11-15', 10), '2026-11-10'::date, 'day_in_month: ordinary day');
SELECT pg_temp.eq(public.day_in_month('2026-11-15', 31), '2026-11-30'::date, 'day_in_month: 31 clamps to 30 in a 30-day month');
SELECT pg_temp.eq(public.day_in_month('2026-12-01', 31), '2026-12-31'::date, 'day_in_month: 31 kept in a 31-day month');
SELECT pg_temp.eq(public.day_in_month('2026-02-10', 31), '2026-02-28'::date, 'day_in_month: 31 clamps to 28 in non-leap February');
SELECT pg_temp.eq(public.day_in_month('2028-02-10', 31), '2028-02-29'::date, 'day_in_month: 31 clamps to 29 in leap February');
SELECT pg_temp.eq(public.day_in_month('2028-02-10', 29), '2028-02-29'::date, 'day_in_month: 29 valid in leap February');

-- ---------------------------------------------------------------- ingest_find_bank_account (service only: run as owner)
SELECT pg_temp.eq(public.ingest_find_bank_account('00000000-0000-0000-0000-0000000000d1', 'tst-uno', 'DOP'), 'd1000000-0000-0000-0000-000000000004'::uuid, 'find_bank_account: matches bank + DOP');
SELECT pg_temp.eq(public.ingest_find_bank_account('00000000-0000-0000-0000-0000000000d1', 'tst-uno', 'USD'), 'd1000000-0000-0000-0000-000000000005'::uuid, 'find_bank_account: matches bank + USD (savings)');
SELECT pg_temp.eq(public.ingest_find_bank_account('00000000-0000-0000-0000-0000000000d1', 'tst-dos', 'DOP'), NULL::uuid, 'find_bank_account: other user''s bank account is not found');
SELECT pg_temp.eq(public.ingest_find_bank_account('00000000-0000-0000-0000-0000000000d2', 'tst-dos', 'DOP'), 'd2000000-0000-0000-0000-000000000001'::uuid, 'find_bank_account: each user finds their own');
SELECT pg_temp.eq(public.ingest_find_bank_account('00000000-0000-0000-0000-0000000000d1', 'tst-zzz', 'DOP'), NULL::uuid, 'find_bank_account: no match -> NULL');

-- Ambiguity returns NULL; archived accounts are ignored.
INSERT INTO public.accounts (id, user_id, name, type, currency, credit_limit, initial_balance, current_balance, institution_id) VALUES
  ('d1000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-0000000000d1', 'Uno DOP bis', 'savings', 'DOP', NULL, 0, 0, 'd0000000-0000-0000-0000-0000000000a1');
SELECT pg_temp.eq(public.ingest_find_bank_account('00000000-0000-0000-0000-0000000000d1', 'tst-uno', 'DOP'), NULL::uuid, 'find_bank_account: two matches -> NULL (ambiguous)');
UPDATE public.accounts SET is_active = false WHERE id = 'd1000000-0000-0000-0000-000000000006';
SELECT pg_temp.eq(public.ingest_find_bank_account('00000000-0000-0000-0000-0000000000d1', 'tst-uno', 'DOP'), 'd1000000-0000-0000-0000-000000000004'::uuid, 'find_bank_account: archived account ignored');

-- ---------------------------------------------------------------- account_family (as the caller)
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

SELECT pg_temp.eq(public.account_family('d1000000-0000-0000-0000-000000000001'), ARRAY['d1000000-0000-0000-0000-000000000001']::uuid[], 'account_family: lone account -> itself');
SELECT pg_temp.eq((SELECT array_agg(x ORDER BY x) FROM unnest(public.account_family('d1000000-0000-0000-0000-000000000002')) x),
  ARRAY['d1000000-0000-0000-0000-000000000002', 'd1000000-0000-0000-0000-000000000003']::uuid[], 'account_family: card + linked USD card');
SELECT pg_temp.eq(public.account_family('d1000000-0000-0000-0000-000000000003'), ARRAY['d1000000-0000-0000-0000-000000000003']::uuid[], 'account_family: from the child only itself (not the parent)');
SELECT pg_temp.eq(public.account_family('d2000000-0000-0000-0000-000000000002'), NULL::uuid[], 'account_family: another user''s card family is invisible (RLS)');
SELECT pg_temp.eq(cardinality(public.account_family('d1000000-0000-0000-0000-000000000002')), 2, 'account_family: does not mix other user''s accounts');

-- ---------------------------------------------------------------- is_usable_category / owns_transaction (RLS helpers)
SELECT pg_temp.eq(public.is_usable_category(NULL), true, 'is_usable_category: NULL (uncategorized) is usable');
SELECT pg_temp.eq(public.is_usable_category('d3000000-0000-0000-0000-000000000001'), true, 'is_usable_category: own category');
SELECT pg_temp.eq(public.is_usable_category((SELECT id FROM public.categories WHERE user_id IS NULL LIMIT 1)), true, 'is_usable_category: system category');
SELECT pg_temp.eq(public.is_usable_category('d3000000-0000-0000-0000-000000000002'), false, 'is_usable_category: another user''s category is not usable');
SELECT pg_temp.eq(public.is_usable_category('d3000000-0000-0000-0000-00000000ffff'), false, 'is_usable_category: unknown id is not usable');
SELECT pg_temp.eq(public.owns_transaction('d4000000-0000-0000-0000-000000000001'), true, 'owns_transaction: own transaction');
SELECT pg_temp.eq(public.owns_transaction('d4000000-0000-0000-0000-000000000002'), false, 'owns_transaction: another user''s transaction');
SELECT pg_temp.eq(public.owns_transaction('d4000000-0000-0000-0000-00000000ffff'), false, 'owns_transaction: unknown id');

RESET ROLE;
ROLLBACK;
