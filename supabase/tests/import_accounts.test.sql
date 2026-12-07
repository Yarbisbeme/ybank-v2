-- Importing several accounts from the template (docs/propuestas/importar-cuentas.md): import_accounts.
-- Run against a LOCAL database (npm run test:sql). Rolled back. Fictitious data.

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

-- The result reports this error at this row and column.
CREATE FUNCTION pg_temp.has_error(p_result jsonb, p_row integer, p_field text, p_code text, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_result->'errors') e
                 WHERE (e->>'row')::integer = p_row AND e->>'field' = p_field AND e->>'code' = p_code) THEN
    RAISE EXCEPTION 'FAIL %: no % at row % / %; got %', label, p_code, p_row, p_field, p_result->'errors';
  END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

CREATE FUNCTION pg_temp.accounts(p_user uuid) RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$
  SELECT count(*) FROM public.accounts WHERE user_id = p_user
$$;
-- type|currency|bank|digits|current balance|initial balance|colour|text theme of one account by name.
CREATE FUNCTION pg_temp.account(p_user uuid, p_name text) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
  SELECT a.type || '|' || a.currency || '|' || coalesce(i.name, '-') || '|' || coalesce(a.last_4_digits, '-') || '|'
         || a.current_balance || '|' || a.initial_balance || '|' || coalesce(a.color, '-') || '|' || a.custom_text_theme
  FROM public.accounts a LEFT JOIN public.institutions i ON i.id = a.institution_id
  WHERE a.user_id = p_user AND a.name = p_name
$$;
CREATE FUNCTION pg_temp.debit_card(p_user uuid, p_name text) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
  SELECT string_agg(d.last4 || '|' || coalesce(d.expiry_date, '-'), ',')
  FROM public.account_digit_aliases d JOIN public.accounts a ON a.id = d.account_id
  WHERE a.user_id = p_user AND a.name = p_name AND d.is_current
$$;
CREATE FUNCTION pg_temp.movements(p_user uuid) RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$
  SELECT count(*) FROM public.transactions WHERE user_id = p_user
$$;

-- A new profile comes with its cash account "Efectivo" (DOP).
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000e1', 'e1@test.local'),
  ('00000000-0000-0000-0000-0000000000e2', 'e2@test.local');
INSERT INTO public.profiles (id) VALUES ('00000000-0000-0000-0000-0000000000e1'), ('00000000-0000-0000-0000-0000000000e2')
  ON CONFLICT (id) DO NOTHING;
INSERT INTO public.accounts (id, user_id, name, type, currency, institution_id, initial_balance, current_balance, last_4_digits) VALUES
  ('e1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e1', 'Vieja', 'savings', 'DOP',
   (SELECT id FROM public.institutions WHERE name = 'Banco Popular'), 100, 100, '5555');

CREATE TEMP TABLE file AS SELECT '[
  {"row": 2, "name": "Nómina", "type": "savings", "institution": "banco popular", "currency": "dop", "last4": "1234", "balance": "10000.456", "debit_last4": "7777"},
  {"row": 3, "name": "Corriente BHD", "type": "checking", "institution": "Banco BHD", "currency": "DOP", "balance": 2500},
  {"row": 4, "name": "Ahorro dólares", "type": "savings", "institution": "Qik Banco Digital", "currency": "USD", "last4": "1234", "balance": "300.10"},
  {"row": 5, "name": "Visa BHD", "type": "credit_card", "institution": "Banco BHD", "currency": "DOP", "last4": "4321", "credit_limit": "50000", "available": "42000", "cutoff_day": "5", "payoff_day": 28},
  {"row": 6, "name": "Cartera USD", "type": "cash", "currency": "USD", "balance": "40"},
  {"row": 7, "name": "Fondo", "type": "investment", "institution": "Banco Popular", "currency": "DOP", "balance": "-0"}
]'::jsonb AS rows;
GRANT SELECT ON file TO authenticated;

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE r jsonb; v_before bigint := pg_temp.accounts('00000000-0000-0000-0000-0000000000e1');
BEGIN
  -- I1: the preview validates without creating anything.
  r := public.import_accounts((SELECT rows FROM file), true);
  PERFORM pg_temp.eq(r->>'ok' || '|' || (r->>'count') || '|' || jsonb_array_length(r->'errors'), 'true|6|0', 'I1 preview: 6 valid rows, no errors');
  PERFORM pg_temp.eq(pg_temp.accounts('00000000-0000-0000-0000-0000000000e1'), v_before, 'I1 preview creates nothing');

  -- I2: the import creates all of them, each balance as its opening balance and no movement.
  r := public.import_accounts((SELECT rows FROM file));
  PERFORM pg_temp.eq(r->>'ok' || '|' || jsonb_array_length(r->'created'), 'true|6', 'I2 six accounts created');
  PERFORM pg_temp.eq(pg_temp.accounts('00000000-0000-0000-0000-0000000000e1'), v_before + 6, 'I2 they are in YBank');
  PERFORM pg_temp.eq(pg_temp.account('00000000-0000-0000-0000-0000000000e1', 'Nómina'),
                     'savings|DOP|Banco Popular|1234|10000.46|10000.46|#0047cc|light', 'I2 savings: bank colour, balance rounded to cents');
  PERFORM pg_temp.eq(pg_temp.account('00000000-0000-0000-0000-0000000000e1', 'Visa BHD'),
                     'credit_card|DOP|Banco BHD|4321|-8000.00|-8000.00|#007a33|light', 'I2 card: debt is available minus limit');
  PERFORM pg_temp.eq((SELECT a.credit_limit || '|' || a.cutoff_day || '|' || a.payoff_day FROM public.accounts a
                      WHERE a.user_id = '00000000-0000-0000-0000-0000000000e1' AND a.name = 'Visa BHD'), '50000.00|5|28', 'I2 card limit and days');
  PERFORM pg_temp.eq(pg_temp.account('00000000-0000-0000-0000-0000000000e1', 'Ahorro dólares'),
                     'savings|USD|Qik Banco Digital|1234|300.10|300.10|#00ffcc|dark', 'I2 same digits in USD; bank text theme');
  PERFORM pg_temp.eq(pg_temp.account('00000000-0000-0000-0000-0000000000e1', 'Cartera USD'),
                     'cash|USD|Efectivo / Cartera|-|40.00|40.00|#1a1a1a|light', 'I2 cash goes to Efectivo / Cartera');
  PERFORM pg_temp.eq(pg_temp.debit_card('00000000-0000-0000-0000-0000000000e1', 'Nómina'), '7777|-', 'I2 debit card: digits only');
  PERFORM pg_temp.eq(pg_temp.movements('00000000-0000-0000-0000-0000000000e1'), 0::bigint, 'I2 no movement made up');

  -- I3: the same file again duplicates nothing.
  r := public.import_accounts((SELECT rows FROM file));
  PERFORM pg_temp.eq(r->>'ok' || '|' || jsonb_array_length(r->'errors') || '|' || jsonb_array_length(r->'created'), 'false|6|0', 'I3 every row reported, none created');
  PERFORM pg_temp.has_error(r, 2, 'name', 'ybank.import_account_exists', 'I3 row 2 already exists');
  PERFORM pg_temp.has_error(r, 6, 'name', 'ybank.import_account_exists', 'I3 cash row already exists');
  PERFORM pg_temp.eq(pg_temp.accounts('00000000-0000-0000-0000-0000000000e1'), v_before + 6, 'I3 nothing duplicated');

  -- I4: the same name with other digits is another account.
  r := public.import_accounts('[{"name": "Nómina", "type": "savings", "institution": "Banco Popular", "currency": "DOP", "last4": "9876", "balance": "1"}]', true);
  PERFORM pg_temp.eq(r->>'ok', 'true', 'I4 a different account with the same name is fine');

  -- I5: every mistake at once, at its row and column, and nothing created.
  r := public.import_accounts('[
    {"row": 2, "type": "savings", "institution": "Banco Popular", "currency": "DOP", "balance": "1"},
    {"row": 3, "name": "A", "type": "piggy", "institution": "Banco Popular", "currency": "DOP", "balance": "1"},
    {"row": 4, "name": "B", "type": "savings", "institution": "Banco Inventado", "currency": "EUR", "balance": "mil"},
    {"row": 5, "name": "C", "type": "savings", "currency": "DOP", "balance": "1", "last4": "55a5"},
    {"row": 6, "name": "D", "type": "credit_card", "institution": "Banco BHD", "currency": "DOP", "available": "", "cutoff_day": "32", "debit_last4": "1111"},
    {"row": 7, "name": "E", "type": "savings", "institution": "Banco BHD", "currency": "DOP", "last4": "5555", "balance": "1"},
    {"row": 8, "name": "F", "type": "savings", "institution": "Banco BHD", "currency": "DOP", "debit_last4": "7777", "balance": "1"},
    {"row": 9, "name": "G", "type": "checking", "institution": "Banco BHD", "currency": "DOP", "last4": "2468", "balance": "1"},
    {"row": 10, "name": "H", "type": "checking", "institution": "Banco BHD", "currency": "DOP", "last4": "2468", "balance": "1"},
    {"row": 11, "name": "g", "type": "checking", "institution": "banco bhd", "currency": "DOP", "last4": "2468", "balance": "1"},
    {"row": 12, "name": "Efectivo", "type": "cash", "currency": "DOP", "balance": "1"}
  ]');
  PERFORM pg_temp.has_error(r, 2, 'name', 'ybank.name_required', 'I5 name required');
  PERFORM pg_temp.has_error(r, 3, 'type', 'ybank.import_type_invalid', 'I5 unknown type');
  PERFORM pg_temp.has_error(r, 4, 'institution', 'ybank.import_bank_unknown', 'I5 unknown bank');
  PERFORM pg_temp.has_error(r, 4, 'currency', 'ybank.import_currency_invalid', 'I5 unknown currency');
  PERFORM pg_temp.has_error(r, 4, 'balance', 'ybank.import_amount_invalid', 'I5 balance not a number');
  PERFORM pg_temp.has_error(r, 5, 'institution', 'ybank.institution_required', 'I5 bank required');
  PERFORM pg_temp.has_error(r, 5, 'last4', 'ybank.last4_required', 'I5 digits must be four numbers');
  PERFORM pg_temp.has_error(r, 6, 'credit_limit', 'ybank.credit_limit_required', 'I5 card needs a limit');
  PERFORM pg_temp.has_error(r, 6, 'available', 'ybank.import_amount_invalid', 'I5 card needs what is available');
  PERFORM pg_temp.has_error(r, 6, 'cutoff_day', 'ybank.import_day_invalid', 'I5 day 32');
  PERFORM pg_temp.has_error(r, 6, 'debit_last4', 'ybank.debit_card_account_type', 'I5 no debit card on a credit card');
  PERFORM pg_temp.has_error(r, 7, 'last4', 'ybank.account_digits_taken', 'I5 digits of an account already in YBank');
  PERFORM pg_temp.has_error(r, 8, 'debit_last4', 'ybank.account_digits_taken', 'I5 digits of a debit card already in YBank');
  PERFORM pg_temp.has_error(r, 10, 'last4', 'ybank.account_digits_taken', 'I5 digits repeated in the file');
  PERFORM pg_temp.has_error(r, 11, 'name', 'ybank.import_row_repeated', 'I5 the same account twice in the file');
  PERFORM pg_temp.has_error(r, 12, 'name', 'ybank.import_account_exists', 'I5 the profile''s cash account already exists');
  PERFORM pg_temp.eq(jsonb_array_length(r->'errors'), 16, 'I5 no other errors (row 9 is valid)');
  PERFORM pg_temp.eq(pg_temp.accounts('00000000-0000-0000-0000-0000000000e1'), v_before + 6, 'I5 nothing created');

  -- I6: the file must have between 1 and 100 rows.
  PERFORM pg_temp.fails_with($q$SELECT public.import_accounts('[]')$q$, 'ybank.import_rows_invalid', 'I6 empty file');
  PERFORM pg_temp.fails_with($q$SELECT public.import_accounts((SELECT jsonb_agg(jsonb_build_object('name', 'x' || g)) FROM generate_series(1, 101) g))$q$,
                             'ybank.import_rows_invalid', 'I6 more than 100 rows');
  PERFORM pg_temp.fails_with($q$SELECT public.import_accounts('{"name": "x"}')$q$, 'ybank.import_rows_invalid', 'I6 not a list');
END $$;
RESET ROLE;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() c JOIN public.accounts a ON a.id = c.account_id
                      WHERE a.user_id = '00000000-0000-0000-0000-0000000000e1' AND c.difference <> 0), 0::bigint, 'I2 balances match their history');
END $$;

-- I7: another person imports the same file: nothing of the first person counts, nothing of theirs changes.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e2","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE r jsonb;
BEGIN
  r := public.import_accounts((SELECT rows FROM file));
  PERFORM pg_temp.eq(r->>'ok' || '|' || jsonb_array_length(r->'created'), 'true|6', 'I7 another person''s accounts are no duplicates');
  PERFORM pg_temp.eq(pg_temp.accounts('00000000-0000-0000-0000-0000000000e1'), 8::bigint, 'I7 the first person''s accounts are untouched');
END $$;
RESET ROLE;

-- I8: signed out.
SELECT set_config('request.jwt.claims', '', true);
SET LOCAL ROLE anon;
DO $$ BEGIN
  PERFORM pg_temp.fails_with($q$SELECT public.import_accounts('[{"name": "x"}]')$q$, '42501', 'I8 not for anonymous');
END $$;
RESET ROLE;

ROLLBACK;
