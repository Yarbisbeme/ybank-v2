-- A repeating expense with a breakdown (migration 20261215200000_scheduled_split): the rule keeps
-- its parts, its amount is their sum, and each day records one movement with those parts inside.
-- Run against a LOCAL database only; rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

CREATE FUNCTION pg_temp.code_of(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE d text;
BEGIN
  EXECUTE p_sql;
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS d = PG_EXCEPTION_DETAIL;
  RETURN coalesce(nullif(d, '')::jsonb ->> 'code', SQLSTATE);
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.code_of(text), pg_temp.eq(anyelement, anyelement, text) TO authenticated;

CREATE FUNCTION pg_temp.as_user(p_id text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', p_id, 'role', 'authenticated')::text, true)
$$;
GRANT EXECUTE ON FUNCTION pg_temp.as_user(text) TO authenticated;

CREATE FUNCTION pg_temp.balance(p_id uuid) RETURNS numeric LANGUAGE sql SECURITY DEFINER AS $$
  SELECT current_balance FROM public.accounts WHERE id = p_id
$$;
GRANT EXECUTE ON FUNCTION pg_temp.balance(uuid) TO authenticated;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000005d1', 'split-a@test.local'),
  ('00000000-0000-0000-0000-0000000005d2', 'split-b@test.local');

INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance, credit_limit) VALUES
  ('5d000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000005d1', 'Efectivo desglose', 'cash', 'DOP', 5000, 5000, NULL),
  ('5d000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000005d1', 'Ahorros desglose', 'savings', 'DOP', 50000, 50000, NULL);

INSERT INTO public.categories (id, user_id, name, type) VALUES
  ('5d200000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000005d1', 'Guagua', 'expense'),
  ('5d200000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000005d1', 'Motoconcho', 'expense'),
  ('5d200000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000005d1', 'Taxi', 'expense'),
  ('5d200000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000005d2', 'Ajena', 'expense');

SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000005d1');
SET LOCAL ROLE authenticated;

-- ---------------------------------------------------------------- D1 saving a rule with parts
DO $$
DECLARE
  v uuid;
  t record;
BEGIN
  -- Transporte from cash, every day: guagua 50 + motoconcho 100 = 150, with no amount typed.
  v := public.save_schedule(jsonb_build_object(
    'client_id', '5d100000-0000-0000-0000-000000000001', 'type', 'expense',
    'account_id', '5d000000-0000-0000-0000-000000000001', 'description', 'Transporte', 'frequency', 'daily',
    'category_id', '5d200000-0000-0000-0000-000000000003',
    'items', jsonb_build_array(
      jsonb_build_object('name', 'Guagua', 'category_id', '5d200000-0000-0000-0000-000000000001', 'amount', 50),
      jsonb_build_object('name', 'Motoconcho', 'category_id', '5d200000-0000-0000-0000-000000000002', 'amount', 100.004))));
  PERFORM pg_temp.eq((SELECT amount FROM public.scheduled_transactions WHERE id = v), 150::numeric, 'D1 the rule''s amount is the sum of its parts');
  PERFORM pg_temp.eq((SELECT category_id FROM public.scheduled_transactions WHERE id = v), NULL::uuid, 'D1 a rule with parts has no category of its own');
  PERFORM pg_temp.eq((SELECT jsonb_array_length(items) FROM public.scheduled_transactions WHERE id = v), 2, 'D1 the rule keeps its two parts');
  PERFORM pg_temp.eq((SELECT items->1->>'amount' FROM public.scheduled_transactions WHERE id = v), '100.00', 'D1 part amounts are kept to the cent');

  -- Today's movement: one Transporte with the two parts inside.
  SELECT x.* INTO t FROM public.transactions x
  WHERE x.id = (SELECT o.transaction_id FROM public.scheduled_occurrences o WHERE o.schedule_id = v AND o.due_date = public.today_rd());
  PERFORM pg_temp.eq(t.amount, 150::numeric, 'D1 today: one movement for the whole');
  PERFORM pg_temp.eq(t.category_id, NULL::uuid, 'D1 today: categorised by its parts');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.transaction_items i WHERE i.transaction_id = t.id), 2::bigint, 'D1 today: the movement has the two parts');
  PERFORM pg_temp.eq((SELECT i.category_id FROM public.transaction_items i WHERE i.transaction_id = t.id AND i.name = 'Motoconcho'),
    '5d200000-0000-0000-0000-000000000002'::uuid, 'D1 today: each part keeps its category');
  PERFORM pg_temp.eq(pg_temp.balance('5d000000-0000-0000-0000-000000000001'), 4850::numeric, 'D1 the balance moved once, by the whole');
END $$;

-- ---------------------------------------------------------------- D2 what is refused
SELECT pg_temp.eq(pg_temp.code_of($$SELECT public.save_schedule(jsonb_build_object(
  'client_id', '5d100000-0000-0000-0000-000000000090', 'type', 'expense', 'account_id', '5d000000-0000-0000-0000-000000000002', 'frequency', 'daily',
  'items', jsonb_build_array(jsonb_build_object('name', 'Sin categoría', 'amount', 50))))$$),
  'ybank.schedule_part_invalid', 'D2 a part without a category is refused');
SELECT pg_temp.eq(pg_temp.code_of($$SELECT public.save_schedule(jsonb_build_object(
  'client_id', '5d100000-0000-0000-0000-000000000091', 'type', 'expense', 'account_id', '5d000000-0000-0000-0000-000000000002', 'frequency', 'daily',
  'items', jsonb_build_array(
    jsonb_build_object('name', 'Guagua', 'category_id', '5d200000-0000-0000-0000-000000000001', 'amount', 50),
    jsonb_build_object('name', 'Cero', 'category_id', '5d200000-0000-0000-0000-000000000001', 'amount', 0))))$$),
  'ybank.schedule_part_invalid', 'D2 a part of 0 is refused');
SELECT pg_temp.eq(pg_temp.code_of($$SELECT public.save_schedule(jsonb_build_object(
  'client_id', '5d100000-0000-0000-0000-000000000092', 'type', 'expense', 'account_id', '5d000000-0000-0000-0000-000000000002', 'frequency', 'daily',
  'items', jsonb_build_array(jsonb_build_object('name', 'Ajena', 'category_id', '5d200000-0000-0000-0000-0000000000b1', 'amount', 50))))$$),
  'ybank.schedule_part_invalid', 'D2 someone else''s category is refused');
SELECT pg_temp.eq(pg_temp.code_of($$SELECT public.save_schedule(jsonb_build_object(
  'client_id', '5d100000-0000-0000-0000-000000000093', 'type', 'expense', 'account_id', '5d000000-0000-0000-0000-000000000002', 'frequency', 'daily',
  'amount', 90,
  'items', jsonb_build_array(jsonb_build_object('name', 'Guagua', 'category_id', '5d200000-0000-0000-0000-000000000001', 'amount', 50))))$$),
  'ybank.split_total_mismatch', 'D2 an amount that is not the sum of the parts is refused');
SELECT pg_temp.eq(pg_temp.code_of($$SELECT public.save_schedule(jsonb_build_object(
  'client_id', '5d100000-0000-0000-0000-000000000094', 'type', 'income', 'account_id', '5d000000-0000-0000-0000-000000000002', 'frequency', 'daily',
  'items', jsonb_build_array(jsonb_build_object('name', 'Guagua', 'category_id', '5d200000-0000-0000-0000-000000000001', 'amount', 50))))$$),
  'ybank.schedule_invalid_rule', 'D2 only an expense is broken down');
SELECT pg_temp.eq((SELECT count(*) FROM public.scheduled_transactions WHERE client_id::text LIKE '5d100000-0000-0000-0000-00000000009%'), 0::bigint,
  'D2 nothing refused was saved');

-- ---------------------------------------------------------------- D3 confirming a day with parts
DO $$
BEGIN
  -- Asked every day from savings: guagua 50 + taxi 200 = 250. Nothing today (starts tomorrow).
  PERFORM public.save_schedule(jsonb_build_object(
    'client_id', '5d100000-0000-0000-0000-000000000002', 'type', 'expense', 'mode', 'ask',
    'account_id', '5d000000-0000-0000-0000-000000000002', 'description', 'Transporte', 'frequency', 'daily',
    'starts_on', public.today_rd() + 1,
    'items', jsonb_build_array(
      jsonb_build_object('name', 'Guagua', 'category_id', '5d200000-0000-0000-0000-000000000001', 'amount', 50),
      jsonb_build_object('name', 'Taxi', 'category_id', '5d200000-0000-0000-0000-000000000003', 'amount', 200))));
END $$;
RESET ROLE;
SELECT public.scheduled_tick(public.today_rd() + 2);
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000005d1');
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_today date := public.today_rd();
  v uuid := (SELECT id FROM public.scheduled_transactions WHERE client_id = '5d100000-0000-0000-0000-000000000002');
  v_occ uuid;
  v_tx uuid;
BEGIN
  v_occ := (SELECT id FROM public.scheduled_occurrences WHERE schedule_id = v AND due_date = v_today + 1);

  PERFORM pg_temp.eq(pg_temp.code_of(format('SELECT public.confirm_occurrence(%L, 300)', v_occ)),
    'ybank.schedule_split_amount', 'D3 a loose total is refused: the parts are changed instead');
  PERFORM pg_temp.eq(pg_temp.code_of(format('SELECT public.confirm_occurrence(%L, %L, %L::jsonb)', v_occ, NULL,
    '[{"name":"Taxi","amount":120}]')), 'ybank.schedule_part_invalid', 'D3 changed parts still need a category');

  -- That day the taxi cost 120 and there was no guagua.
  v_tx := public.confirm_occurrence(v_occ, NULL, jsonb_build_array(
    jsonb_build_object('name', 'Taxi', 'category_id', '5d200000-0000-0000-0000-000000000003', 'amount', 120)));
  PERFORM pg_temp.eq((SELECT amount FROM public.transactions WHERE id = v_tx), 120::numeric, 'D3 confirmed with its changed parts');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.transaction_items WHERE transaction_id = v_tx), 1::bigint, 'D3 the movement has that day''s parts');
  PERFORM pg_temp.eq((SELECT amount FROM public.scheduled_transactions WHERE id = v), 250::numeric, 'D3 the rule keeps its own total');
  PERFORM pg_temp.eq((SELECT jsonb_array_length(items) FROM public.scheduled_transactions WHERE id = v), 2, 'D3 and its own parts');
  PERFORM pg_temp.eq(pg_temp.balance('5d000000-0000-0000-0000-000000000002'), 49880::numeric, 'D3 the balance moved by what was confirmed');

  PERFORM pg_temp.eq((SELECT u.amount FROM public.upcoming_scheduled(v_today + 1, v_today + 1) u WHERE u.schedule_id = v),
    120::numeric, 'D3 the day shows what it was confirmed with');
  PERFORM pg_temp.eq((SELECT jsonb_array_length(u.items) FROM public.upcoming_scheduled(v_today + 1, v_today + 2) u
                      WHERE u.schedule_id = v AND u.due_date = v_today + 1), 1, 'D3 and its own parts');
  PERFORM pg_temp.eq((SELECT jsonb_array_length(u.items) FROM public.upcoming_scheduled(v_today + 1, v_today + 2) u
                      WHERE u.schedule_id = v AND u.due_date = v_today + 2), 2, 'D3 the next day shows the rule''s parts');

  PERFORM public.undo_occurrence(v_occ);
  PERFORM pg_temp.eq((SELECT items FROM public.scheduled_occurrences WHERE id = v_occ), NULL::jsonb, 'D3 undo forgets that day''s parts');
  PERFORM pg_temp.eq(pg_temp.balance('5d000000-0000-0000-0000-000000000002'), 50000::numeric, 'D3 undo: the balance is back');

  -- Confirmed as planned: the rule's parts, and the same total is fine.
  v_tx := public.confirm_occurrence(v_occ, 250);
  PERFORM pg_temp.eq((SELECT count(*) FROM public.transaction_items WHERE transaction_id = v_tx), 2::bigint, 'D3 confirmed as planned: the rule''s parts');
  PERFORM pg_temp.eq((SELECT items FROM public.scheduled_occurrences WHERE id = v_occ), NULL::jsonb, 'D3 and nothing changed is kept for that day');
END $$;
RESET ROLE;

-- ---------------------------------------------------------------- D4 the engine, an edit and a deleted category
DO $$
DECLARE
  v_today date := public.today_rd();
  v uuid := (SELECT id FROM public.scheduled_transactions WHERE client_id = '5d100000-0000-0000-0000-000000000001');
  v_tx uuid;
BEGIN
  -- The engine already ran for the day after tomorrow in D3: this auto rule was recorded then.
  v_tx := (SELECT transaction_id FROM public.scheduled_occurrences WHERE schedule_id = v AND due_date = v_today + 2);
  PERFORM pg_temp.eq((SELECT count(*) FROM public.transaction_items WHERE transaction_id = v_tx), 2::bigint, 'D4 the engine records the parts');
  PERFORM pg_temp.eq((SELECT origin FROM public.transactions WHERE id = v_tx), 'scheduled', 'D4 with origin scheduled');

  -- The motoconcho category is deleted: the next day still records, that part without a category.
  DELETE FROM public.categories WHERE id = '5d200000-0000-0000-0000-000000000002';
  PERFORM public.scheduled_tick(v_today + 3);
  v_tx := (SELECT transaction_id FROM public.scheduled_occurrences WHERE schedule_id = v AND due_date = v_today + 3);
  PERFORM pg_temp.eq((SELECT status FROM public.scheduled_occurrences WHERE schedule_id = v AND due_date = v_today + 3), 'recorded',
    'D4 a deleted category does not stop the day');
  PERFORM pg_temp.eq((SELECT category_id FROM public.transaction_items WHERE transaction_id = v_tx AND name = 'Motoconcho'), NULL::uuid,
    'D4 that part is recorded without a category');
END $$;

SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000005d1');
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_today date := public.today_rd();
  v uuid := (SELECT id FROM public.scheduled_transactions WHERE client_id = '5d100000-0000-0000-0000-000000000001');
  v_old uuid := (SELECT transaction_id FROM public.scheduled_occurrences WHERE schedule_id = v AND due_date = v_today + 2);
BEGIN
  -- An edit changes the days to come; what was recorded keeps its parts.
  PERFORM public.save_schedule(jsonb_build_object(
    'id', v, 'type', 'expense', 'account_id', '5d000000-0000-0000-0000-000000000001', 'description', 'Transporte',
    'frequency', 'daily',
    'items', jsonb_build_array(jsonb_build_object('name', 'Guagua', 'category_id', '5d200000-0000-0000-0000-000000000001', 'amount', 75))));
  PERFORM pg_temp.eq((SELECT amount FROM public.scheduled_transactions WHERE id = v), 75::numeric, 'D4 the edited rule has its new total');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.transaction_items WHERE transaction_id = v_old), 2::bigint, 'D4 a recorded day keeps its parts');
  PERFORM pg_temp.eq((SELECT amount FROM public.transactions WHERE id = v_old), 150::numeric, 'D4 and its total');

  -- Taking the parts away: back to a plain rule with its category.
  PERFORM public.save_schedule(jsonb_build_object(
    'id', v, 'type', 'expense', 'account_id', '5d000000-0000-0000-0000-000000000001', 'amount', 80,
    'category_id', '5d200000-0000-0000-0000-000000000003', 'frequency', 'daily', 'items', '[]'::jsonb));
  PERFORM pg_temp.eq((SELECT items FROM public.scheduled_transactions WHERE id = v), '[]'::jsonb, 'D4 the parts can be taken away');
  PERFORM pg_temp.eq((SELECT category_id FROM public.scheduled_transactions WHERE id = v), '5d200000-0000-0000-0000-000000000003'::uuid,
    'D4 and the rule has its category again');
END $$;
RESET ROLE;

-- ---------------------------------------------------------------- D5 the books
SELECT pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint,
  'D5 every balance matches its history');

ROLLBACK;
