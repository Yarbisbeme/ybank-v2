-- list_transactions: the movements list and its filters (20261202140000_list_transactions.sql).
-- Scenarios LT1-LT9. Run against a LOCAL database (npm run test:sql). Rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;
-- "description|type|amount" of each row, in order.
CREATE FUNCTION pg_temp.brief(r jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(concat_ws('|', x->>'description', x->>'type', (x->>'amount')::numeric::float8), '; ' ORDER BY n)
  FROM jsonb_array_elements(r->'transactions') WITH ORDINALITY AS e(x, n)
$$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000ac', 'ac@test.local'),
  ('00000000-0000-0000-0000-0000000000ad', 'ad@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance) VALUES
  ('ac000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000ac', 'Pesos', 'savings', 'DOP', 100000, 100000),
  ('ac000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000ac', 'Dolares', 'savings', 'USD', 0, 0),
  ('ad000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000ad', 'Ajena', 'savings', 'DOP', 1000, 1000);
INSERT INTO public.categories (id, user_id, name, type) VALUES
  ('ac000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000ac', 'Cat A', 'expense'),
  ('ac000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000ac', 'Cat B', 'expense');
INSERT INTO public.tags (id, user_id, name) VALUES
  ('ac000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000ac', 'uno'),
  ('ac000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000ac', 'dos');
INSERT INTO public.transactions (id, user_id, account_id, transfer_to_account_id, type, amount, target_amount, exchange_rate, description, date, category_id) VALUES
  ('ac000000-0000-0000-0000-000000000011', '00000000-0000-0000-0000-0000000000ac', 'ac000000-0000-0000-0000-000000000001', NULL, 'expense', 1000, NULL, NULL, 'Recibo', '2026-11-10', NULL),
  ('ac000000-0000-0000-0000-000000000012', '00000000-0000-0000-0000-0000000000ac', 'ac000000-0000-0000-0000-000000000001', NULL, 'expense', 50, NULL, NULL, 'Descuento 10% cafe', '2026-11-11', 'ac000000-0000-0000-0000-0000000000c1'),
  ('ac000000-0000-0000-0000-000000000013', '00000000-0000-0000-0000-0000000000ac', 'ac000000-0000-0000-0000-000000000001', 'ac000000-0000-0000-0000-000000000002', 'transfer', 600, 10, 60, 'Cambio', '2026-11-12', NULL),
  ('ac000000-0000-0000-0000-000000000014', '00000000-0000-0000-0000-0000000000ac', 'ac000000-0000-0000-0000-000000000002', NULL, 'income', 5, NULL, NULL, 'Regalo', '2026-11-13', NULL),
  ('ad000000-0000-0000-0000-000000000011', '00000000-0000-0000-0000-0000000000ad', 'ad000000-0000-0000-0000-000000000001', NULL, 'expense', 7, NULL, NULL, 'Ajeno', '2026-11-14', NULL);
INSERT INTO public.transaction_items (transaction_id, name, quantity, unit_price, category_id) VALUES
  ('ac000000-0000-0000-0000-000000000011', 'Pan', 1, 600, 'ac000000-0000-0000-0000-0000000000c1'),
  ('ac000000-0000-0000-0000-000000000011', 'Libro', 1, 400, 'ac000000-0000-0000-0000-0000000000c2');
INSERT INTO public.transaction_tags (transaction_id, tag_id) VALUES
  ('ac000000-0000-0000-0000-000000000012', 'ac000000-0000-0000-0000-0000000000f1'),
  ('ac000000-0000-0000-0000-000000000012', 'ac000000-0000-0000-0000-0000000000f2');
-- LT7: 25 movements saved together (same date and created_at), all of one category.
INSERT INTO public.transactions (user_id, account_id, type, amount, description, date, category_id)
SELECT '00000000-0000-0000-0000-0000000000ac', 'ac000000-0000-0000-0000-000000000001', 'expense', 1, 'Lote ' || n, '2026-10-01', 'ac000000-0000-0000-0000-0000000000c2'
FROM generate_series(1, 25) n;

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000ac","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE r jsonb; x jsonb; v_all text[];
  c_dop uuid := 'ac000000-0000-0000-0000-000000000001';
  c_usd uuid := 'ac000000-0000-0000-0000-000000000002';
  c_a uuid := 'ac000000-0000-0000-0000-0000000000c1';
  c_b uuid := 'ac000000-0000-0000-0000-0000000000c2';
BEGIN
  -- LT1. No filters: newest first, only mine, a transfer is a transfer, with what the screen shows.
  r := public.list_transactions(p_limit => 4);
  PERFORM pg_temp.eq(pg_temp.brief(r), 'Regalo|income|5; Cambio|transfer|600; Descuento 10% cafe|expense|50; Recibo|expense|1000', 'LT1 newest first');
  PERFORM pg_temp.eq((r->>'total')::int, 29, 'LT1 total counts every movement of mine, none of others');
  x := r->'transactions'->3;
  PERFORM pg_temp.eq(jsonb_array_length(x->'items'), 2, 'LT1 a split brings its items');
  PERFORM pg_temp.eq(x->'account'->>'currency', 'DOP', 'LT1 with its account');
  PERFORM pg_temp.eq(jsonb_typeof(x->'category'), 'null', 'LT1 no category is null');
  PERFORM pg_temp.eq(r->'transactions'->1->'transfer_to_account'->>'name', 'Dolares', 'LT1 with its destination');

  -- LT2. Category: the matching item with its amount, or the movement itself.
  r := public.list_transactions(p_category_id => c_a);
  PERFORM pg_temp.eq(pg_temp.brief(r), 'Descuento 10% cafe|expense|50; Recibo ↳ Pan|expense|600', 'LT2 item of the category');
  x := r->'transactions'->1;
  PERFORM pg_temp.eq((x->>'is_split_child')::boolean AND x->>'id' LIKE 'ac000000-0000-0000-0000-000000000011-item-%', true, 'LT2 marked as part of a split');
  PERFORM pg_temp.eq(x->'category'->>'name', 'Cat A', 'LT2 with the item category');

  -- LT3. A transfer seen from each account.
  PERFORM pg_temp.eq(pg_temp.brief(public.list_transactions(p_account_id => c_usd)), 'Regalo|income|5; Cambio|income|10', 'LT3 received: income, with the amount that arrived');
  r := public.list_transactions(p_account_id => c_dop, p_start_date => '2026-11-12');
  PERFORM pg_temp.eq(pg_temp.brief(r), 'Cambio|expense|600', 'LT3 sent: expense');
  PERFORM pg_temp.eq(r->'transactions'->0->>'original_type', 'transfer', 'LT3 the real type is kept');

  -- LT4. Type, with and without an account.
  PERFORM pg_temp.eq(pg_temp.brief(public.list_transactions(p_type => 'income')), 'Regalo|income|5', 'LT4 income');
  PERFORM pg_temp.eq(pg_temp.brief(public.list_transactions(p_account_id => c_usd, p_type => 'income')), 'Regalo|income|5; Cambio|income|10', 'LT4 income of an account includes what it received');
  PERFORM pg_temp.eq(public.list_transactions(p_account_id => c_usd, p_type => 'expense')->>'total', '0', 'LT4 expense of the receiving account: none');
  PERFORM pg_temp.eq(public.list_transactions(p_account_id => c_usd, p_type => 'transfer')->>'total', '1', 'LT4 transfers of an account, either way');

  -- LT5. Search: any case, and % is a character, not a wildcard.
  PERFORM pg_temp.eq(pg_temp.brief(public.list_transactions(p_search => ' DESCUENTO 10% ')), 'Descuento 10% cafe|expense|50', 'LT5 search');
  PERFORM pg_temp.eq(public.list_transactions(p_search => '1%c')->>'total', '0', 'LT5 % is not a wildcard');

  -- LT6. Dates include both ends; a tag filter keeps every tag of the movement.
  PERFORM pg_temp.eq(public.list_transactions(p_start_date => '2026-11-10', p_end_date => '2026-11-12')->>'total', '3', 'LT6 both ends included');
  r := public.list_transactions(p_tag_id => 'ac000000-0000-0000-0000-0000000000f1');
  PERFORM pg_temp.eq(r->>'total', '1', 'LT6 by tag');
  PERFORM pg_temp.eq(jsonb_array_length(r->'transactions'->0->'tags'), 2, 'LT6 with all its tags');

  -- LT7. A category with more than one page: the total is the whole, and nothing repeats or is lost.
  SELECT array_agg(e->>'id') INTO v_all
  FROM generate_series(0, 2) pg, jsonb_array_elements(public.list_transactions(p_category_id => c_b, p_limit => 10, p_offset => pg * 10)->'transactions') e;
  PERFORM pg_temp.eq(public.list_transactions(p_category_id => c_b, p_limit => 10)->>'total', '26', 'LT7 total of the category, not of the page');
  PERFORM pg_temp.eq((SELECT count(DISTINCT u)::int FROM unnest(v_all) u), 26, 'LT7 every row exactly once');
  PERFORM pg_temp.eq(array_length(v_all, 1), 26, 'LT7 no repeats');

  -- LT8. Past the end: no rows, same total. The page size is capped.
  r := public.list_transactions(p_offset => 1000);
  PERFORM pg_temp.eq(r->'transactions', '[]'::jsonb, 'LT8 empty page');
  PERFORM pg_temp.eq(r->>'total', '29', 'LT8 same total');
  PERFORM pg_temp.eq(jsonb_array_length(public.list_transactions(p_limit => 0)->'transactions'), 1, 'LT8 at least one row per page');

  -- LT9. Someone else's account: nothing.
  PERFORM pg_temp.eq(public.list_transactions(p_account_id => 'ad000000-0000-0000-0000-000000000001')->>'total', '0', 'LT9 another user''s account');
END $$;
RESET ROLE;
SELECT pg_temp.eq(has_function_privilege('anon', 'public.list_transactions(uuid, public.transaction_type, uuid, uuid, date, date, text, integer, integer)', 'EXECUTE'), false, 'LT9 not for visitors');

ROLLBACK;
