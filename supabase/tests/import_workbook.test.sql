-- Importing accounts and their movements from the template: import_workbook
-- (20261228100000_import_workbook_movements.sql). Run against a LOCAL database (npm run test:sql).
-- Rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

CREATE FUNCTION pg_temp.fails_with(sql text, expected_key text, label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_detail text; v_key text;
BEGIN
  BEGIN
    EXECUTE sql;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
    v_key := CASE WHEN v_detail LIKE '{%' THEN v_detail::jsonb->>'code' ELSE SQLSTATE END;
    IF v_key IS DISTINCT FROM expected_key THEN
      RAISE EXCEPTION 'FAIL %: expected %, got % (%)', label, expected_key, v_key, SQLERRM;
    END IF;
    RAISE NOTICE 'ok  % (%)', label, v_key;
    RETURN;
  END;
  RAISE EXCEPTION 'FAIL %: expected an error', label;
END $$;

CREATE FUNCTION pg_temp.has_error(p_result jsonb, p_sheet text, p_row integer, p_field text, p_code text, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_result->'errors') e
                 WHERE e->>'sheet' = p_sheet AND (e->>'row')::integer = p_row AND e->>'field' = p_field AND e->>'code' = p_code) THEN
    RAISE EXCEPTION 'FAIL %: no % at % row % / %; got %', label, p_code, p_sheet, p_row, p_field, p_result->'errors';
  END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

-- Status of one movement row in a result.
CREATE FUNCTION pg_temp.status(p_result jsonb, p_row integer) RETURNS text LANGUAGE sql AS $$
  SELECT r->>'status' FROM jsonb_array_elements(p_result->'rows') r WHERE (r->>'row')::integer = p_row
$$;

CREATE FUNCTION pg_temp.balances(p_user uuid, p_name text) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
  SELECT a.current_balance || '|' || a.initial_balance FROM public.accounts a WHERE a.user_id = p_user AND a.name = p_name
$$;
CREATE FUNCTION pg_temp.movements(p_user uuid) RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$
  SELECT count(*) FROM public.transactions WHERE user_id = p_user
$$;
CREATE FUNCTION pg_temp.imported(p_user uuid) RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$
  SELECT count(*) FROM public.transactions WHERE user_id = p_user AND origin = 'import'
$$;
-- Sum of the differences between each account's balance and its history (0 = consistent).
CREATE FUNCTION pg_temp.drift(p_user uuid) RETURNS numeric LANGUAGE sql SECURITY DEFINER AS $$
  SELECT coalesce(sum(abs(c.difference)), 0) FROM public.account_balance_check() c
  JOIN public.accounts a ON a.id = c.account_id WHERE a.user_id = p_user
$$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000f1', 'f1@test.local'),
  ('00000000-0000-0000-0000-0000000000f2', 'f2@test.local');
INSERT INTO public.profiles (id) VALUES ('00000000-0000-0000-0000-0000000000f1'), ('00000000-0000-0000-0000-0000000000f2')
  ON CONFLICT (id) DO NOTHING;
-- An account the person opened 30 days ago with 1,000, and two with the same name.
INSERT INTO public.accounts (id, user_id, name, type, currency, institution_id, initial_balance, current_balance, last_4_digits, created_at) VALUES
  ('f1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000f1', 'Vieja', 'savings', 'DOP',
   (SELECT id FROM public.institutions WHERE name = 'Banco Popular'), 1000, 1000, '5555', now() - interval '30 days'),
  ('f1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000f1', 'Doble', 'savings', 'DOP',
   (SELECT id FROM public.institutions WHERE name = 'Banco Popular'), 0, 0, '6666', now()),
  ('f1000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000f1', 'Doble', 'savings', 'USD',
   (SELECT id FROM public.institutions WHERE name = 'Banco Popular'), 0, 0, '6666', now());

CREATE TEMP TABLE file AS SELECT
  '[
    {"row": 2, "name": "Nómina", "type": "savings", "institution": "Banco Popular", "currency": "DOP", "last4": "1234", "balance": "10000"},
    {"row": 3, "name": "Visa BHD", "type": "credit_card", "institution": "Banco BHD", "currency": "DOP", "last4": "4321", "credit_limit": "50000", "available": "42000"}
  ]'::jsonb AS accounts,
  jsonb_build_array(
    jsonb_build_object('row', 2, 'account', 'nómina', 'date', (public.today_rd() - 10)::text, 'type', 'income', 'amount', '25000', 'description', 'Salario'),
    jsonb_build_object('row', 3, 'account', 'Nómina', 'date', (public.today_rd() - 5)::text, 'type', 'expense', 'amount', '350.5', 'description', 'Colmado', 'category', 'compras'),
    jsonb_build_object('row', 4, 'account', 'Nómina', 'date', (public.today_rd() - 5)::text, 'type', 'expense', 'amount', '350.5', 'description', 'Colmado'),
    jsonb_build_object('row', 5, 'account', 'Visa BHD', 'date', (public.today_rd() - 3)::text, 'type', 'expense', 'amount', '1200', 'description', 'Super')
  ) AS movements;
GRANT SELECT ON file TO authenticated;

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE r jsonb; u uuid := '00000000-0000-0000-0000-0000000000f1'; v_before bigint := pg_temp.movements('00000000-0000-0000-0000-0000000000f1');
BEGIN
  -- W1: the preview validates both sheets and creates nothing.
  r := public.import_workbook((SELECT accounts FROM file), (SELECT movements FROM file), true);
  PERFORM pg_temp.eq(r->>'ok' || '|' || jsonb_array_length(r->'errors'), 'true|0', 'W1 preview: no errors');
  PERFORM pg_temp.eq(r->'movements'->>'history', '4', 'W1 movements of new accounts are history inside the typed balance');
  PERFORM pg_temp.eq(pg_temp.movements(u), v_before, 'W1 preview creates nothing');

  -- W2: the import creates the accounts and their movements; each balance stays the one typed.
  r := public.import_workbook((SELECT accounts FROM file), (SELECT movements FROM file));
  PERFORM pg_temp.eq(r->>'ok' || '|' || jsonb_array_length(r->'accounts'->'created') || '|' || (r->'movements'->>'created'),
                     'true|2|4', 'W2 two accounts and four movements created');
  PERFORM pg_temp.eq(pg_temp.balances(u, 'Nómina'), '10000.00|-14299.00', 'W2 savings ends at its typed balance; the opening holds the history');
  PERFORM pg_temp.eq(pg_temp.balances(u, 'Visa BHD'), '-8000.00|-6800.00', 'W2 card: available stays as typed (42,000 of 50,000)');
  PERFORM pg_temp.eq(pg_temp.imported(u), 4::bigint, 'W2 the movements are marked as imported');
  PERFORM pg_temp.eq((SELECT c.name FROM public.transactions t JOIN public.categories c ON c.id = t.category_id
                      WHERE t.user_id = u AND t.description = 'Colmado' AND t.category_id IS NOT NULL), 'Compras', 'W2 category by name, any case');
  PERFORM pg_temp.eq(pg_temp.drift(u), 0::numeric, 'W2 every balance matches its history');

  -- W3: the same movements again duplicate nothing (the accounts sheet left out: they exist now).
  r := public.import_workbook('[]', (SELECT movements FROM file));
  PERFORM pg_temp.eq(r->>'ok' || '|' || (r->'movements'->>'exists') || '|' || (r->'movements'->>'created'), 'true|4|0', 'W3 all four already in YBank, none created');
  PERFORM pg_temp.eq(pg_temp.movements(u), v_before + 4, 'W3 nothing duplicated');

  -- W4: the whole file again: its accounts are reported as existing, nothing is created.
  r := public.import_workbook((SELECT accounts FROM file), (SELECT movements FROM file));
  PERFORM pg_temp.has_error(r, 'accounts', 2, 'name', 'ybank.import_account_exists', 'W4 account row reported on its sheet');
  PERFORM pg_temp.eq(pg_temp.movements(u), v_before + 4, 'W4 nothing created');

  -- W5: an account already in YBank. Up to the day its balance was set the movement is history (the
  -- balance stays); after it, it is new and moves the balance. An equal one in YBank is skipped.
  PERFORM public.save_transaction(jsonb_build_object('account_id', 'f1000000-0000-0000-0000-000000000001', 'type', 'expense',
                                                     'amount', 100, 'date', public.today_rd() - 2, 'description', 'A mano'));
  r := public.import_workbook('[]', jsonb_build_array(
    jsonb_build_object('row', 2, 'account', 'Vieja', 'date', (public.today_rd() - 40)::text, 'type', 'income', 'amount', '500'),
    jsonb_build_object('row', 3, 'account', 'Vieja', 'date', (public.today_rd() - 4)::text, 'type', 'expense', 'amount', '200'),
    jsonb_build_object('row', 4, 'account', 'Vieja', 'date', (public.today_rd() - 2)::text, 'type', 'expense', 'amount', '100', 'description', 'Otra forma')
  ), true);
  PERFORM pg_temp.eq(pg_temp.status(r, 2) || '|' || pg_temp.status(r, 3) || '|' || pg_temp.status(r, 4), 'history|new|exists', 'W5 preview: history, new, already there');
  PERFORM pg_temp.eq((SELECT e->>'balanceBefore' || '>' || (e->>'balanceAfter') FROM jsonb_array_elements(r->'effects') e),
                     '900.00>700.00', 'W5 preview tells the balance before and after');
  r := public.import_workbook('[]', jsonb_build_array(
    jsonb_build_object('row', 2, 'account', 'Vieja', 'date', (public.today_rd() - 40)::text, 'type', 'income', 'amount', '500'),
    jsonb_build_object('row', 3, 'account', 'Vieja', 'date', (public.today_rd() - 4)::text, 'type', 'expense', 'amount', '200'),
    jsonb_build_object('row', 4, 'account', 'Vieja', 'date', (public.today_rd() - 2)::text, 'type', 'expense', 'amount', '100', 'description', 'Otra forma')
  ));
  PERFORM pg_temp.eq(r->'movements'->>'created', '2', 'W5 two created, the equal one skipped');
  PERFORM pg_temp.eq(pg_temp.balances(u, 'Vieja'), '700.00|500.00', 'W5 history kept the balance, the new expense moved it');
  PERFORM pg_temp.eq(pg_temp.drift(u), 0::numeric, 'W5 every balance matches its history');

  -- W6: every mistake at once, at its row and column, and nothing created.
  r := public.import_workbook('[]', jsonb_build_array(
    jsonb_build_object('row', 2, 'date', public.today_rd()::text, 'type', 'expense', 'amount', '1'),
    jsonb_build_object('row', 3, 'account', 'Inventada', 'date', public.today_rd()::text, 'type', 'expense', 'amount', '1'),
    jsonb_build_object('row', 4, 'account', 'Doble', 'date', public.today_rd()::text, 'type', 'expense', 'amount', '1'),
    jsonb_build_object('row', 5, 'account', 'Vieja', 'date', '2026-02-30', 'type', 'expense', 'amount', '1'),
    jsonb_build_object('row', 6, 'account', 'Vieja', 'date', (public.today_rd() + 1)::text, 'type', 'transfer', 'amount', '0'),
    jsonb_build_object('row', 7, 'account', 'Vieja', 'date', public.today_rd()::text, 'type', 'expense', 'amount', '-5'),
    jsonb_build_object('row', 8, 'account', 'Vieja', 'date', public.today_rd()::text, 'type', 'expense', 'amount', 'mil', 'category', 'No existe'),
    jsonb_build_object('row', 9, 'account', 'Vieja', 'date', public.today_rd()::text, 'type', 'expense', 'amount', '1',
                       'category_id', (SELECT id FROM public.categories WHERE user_id IS NULL AND type = 'income' LIMIT 1))
  ));
  PERFORM pg_temp.has_error(r, 'movements', 2, 'account', 'ybank.import_movement_account_required', 'W6 account required');
  PERFORM pg_temp.has_error(r, 'movements', 3, 'account', 'ybank.import_movement_account_unknown', 'W6 unknown account');
  PERFORM pg_temp.has_error(r, 'movements', 4, 'account', 'ybank.import_movement_account_ambiguous', 'W6 two accounts with that name');
  PERFORM pg_temp.has_error(r, 'movements', 5, 'date', 'ybank.import_date_invalid', 'W6 date that does not exist');
  PERFORM pg_temp.has_error(r, 'movements', 6, 'date', 'ybank.import_date_future', 'W6 date after today');
  PERFORM pg_temp.has_error(r, 'movements', 6, 'type', 'ybank.import_movement_type_invalid', 'W6 transfers are not imported');
  PERFORM pg_temp.has_error(r, 'movements', 6, 'amount', 'ybank.import_amount_invalid', 'W6 zero amount');
  PERFORM pg_temp.has_error(r, 'movements', 7, 'amount', 'ybank.import_amount_invalid', 'W6 negative amount');
  PERFORM pg_temp.has_error(r, 'movements', 8, 'amount', 'ybank.import_amount_invalid', 'W6 amount not a number');
  PERFORM pg_temp.has_error(r, 'movements', 8, 'category', 'ybank.import_category_unknown', 'W6 unknown category');
  PERFORM pg_temp.has_error(r, 'movements', 9, 'category', 'ybank.import_category_type', 'W6 income category on an expense');
  PERFORM pg_temp.eq(r->'movements'->>'created', '0', 'W6 nothing created');
  PERFORM pg_temp.eq(pg_temp.movements(u), v_before + 7, 'W6 no movement added');

  -- W7: limits.
  PERFORM pg_temp.fails_with($q$SELECT public.import_workbook('[]', '[]')$q$, 'ybank.import_workbook_empty', 'W7 empty file');
  PERFORM pg_temp.fails_with(
    $q$SELECT public.import_workbook('[]', (SELECT jsonb_agg(jsonb_build_object('row', g)) FROM generate_series(1, 2001) g))$q$,
    'ybank.import_movements_too_many', 'W7 more than 2000 movements');

  -- W8: the opening balance moves only inside import_workbook.
  PERFORM pg_temp.fails_with($q$SELECT public.import_shift_opening('f1000000-0000-0000-0000-000000000001', 100)$q$,
                             'ybank.import_history_only', 'W8 import_shift_opening cannot be called on its own');
  PERFORM pg_temp.eq(pg_temp.balances(u, 'Vieja'), '700.00|500.00', 'W8 balance untouched');
END $$;

RESET ROLE;

-- W9: another person cannot reach these accounts by name.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f2","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE r jsonb;
BEGIN
  r := public.import_workbook('[]', jsonb_build_array(
    jsonb_build_object('row', 2, 'account', 'Vieja', 'date', public.today_rd()::text, 'type', 'expense', 'amount', '1')));
  PERFORM pg_temp.has_error(r, 'movements', 2, 'account', 'ybank.import_movement_account_unknown', 'W9 someone else''s account is unknown');
END $$;
RESET ROLE;

-- W10: without a session.
SELECT set_config('request.jwt.claims', '', true);
SET LOCAL ROLE anon;
SELECT pg_temp.fails_with($q$SELECT public.import_workbook('[]', '[]')$q$, '42501', 'W10 anon cannot call it');
RESET ROLE;

ROLLBACK;
