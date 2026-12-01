-- Translation keys of the system categories (20261201220000_category_keys.sql).
-- Run against a LOCAL database (npm run test:sql). Rolled back. Fictitious user.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.categories WHERE user_id IS NULL AND key IS NULL), 0::bigint, 'every seeded system category has a key');
  PERFORM pg_temp.eq((SELECT key FROM public.categories WHERE id = 'b742cca4-6c83-4643-98d2-cb31dff71825'), 'gifts', 'gifts (expense)');
  PERFORM pg_temp.eq((SELECT key FROM public.categories WHERE id = '1aebc1c6-a6d7-449a-9c64-4595163ef40b'), 'gifts_received', 'gifts_received (income)');
END $$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000c7', 'c7@test.local');

DO $$ BEGIN
  BEGIN
    INSERT INTO public.categories (name, type, user_id, key) VALUES ('Mía', 'expense', '00000000-0000-0000-0000-0000000000c7', 'mine');
    RAISE EXCEPTION 'FAIL a user category got a key';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'ok  a category someone creates never has a key';
  END;
  BEGIN
    INSERT INTO public.categories (name, type, key) VALUES ('Otra comida', 'expense', 'food');
    RAISE EXCEPTION 'FAIL a duplicated system key';
  EXCEPTION WHEN unique_violation THEN RAISE NOTICE 'ok  system keys are unique';
  END;
  BEGIN
    INSERT INTO public.categories (name, type, key) VALUES ('Mal', 'expense', 'Not A Key');
    RAISE EXCEPTION 'FAIL a malformed key';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'ok  keys are lowercase snake_case';
  END;
END $$;

-- The month breakdown returns the key next to the name.
INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance) VALUES
  ('c7000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c7', 'Cuenta', 'savings', 'DOP', 1000, 1000);
INSERT INTO public.categories (id, name, type, user_id) VALUES
  ('c7000000-0000-0000-0000-0000000000ca', 'Mi categoría', 'expense', '00000000-0000-0000-0000-0000000000c7');
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c7","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM public.save_transaction('{"type":"expense","account_id":"c7000000-0000-0000-0000-000000000001","amount":100,"date":"2026-12-01","category_id":"afad66d6-07b3-4879-b3ed-6d72f97a1623"}');
  PERFORM public.save_transaction('{"type":"expense","account_id":"c7000000-0000-0000-0000-000000000001","amount":50,"date":"2026-12-01","category_id":"c7000000-0000-0000-0000-0000000000ca"}');
  PERFORM pg_temp.eq((SELECT category_key FROM public.spending_by_day('2026-12-01', '2026-12-01') WHERE category_name = 'Supermercado'), 'groceries', 'spending_by_day gives the key');
  PERFORM pg_temp.eq((SELECT category_key FROM public.spending_by_day('2026-12-01', '2026-12-01') WHERE category_name = 'Mi categoría'), NULL::text, 'and NULL for a user category');
END $$;
RESET ROLE;

ROLLBACK;
