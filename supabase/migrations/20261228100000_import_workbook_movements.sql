-- Import movements from the template, next to its accounts (owner, 2026-12-28: "subir movimientos
-- de las cuentas, no solo el Excel con las cuentas").
--
-- The template gains a "Movimientos" sheet: one row per income or expense, naming its account. The
-- account can be a row of the same file or one the person already has in YBank. import_workbook
-- takes both sheets and does it all in one transaction: the accounts through import_accounts
-- (unchanged), then the movements through save_transaction.
--
-- The rule that keeps balances right (the same one statement_preview uses since 2026-12-08): an
-- account's balance holds everything up to its anchor (account_balance_anchor: the day it was created,
-- or the day before its history_from, or its latest balance adjustment). A movement dated up to then is history already inside that balance: it is recorded
-- and the opening balance moves the other way, so the balance the person typed (or sees today) stays
-- as it is. A later movement is new and moves the balance, like adding it by hand. For an account of
-- the same file the anchor is today, so all its movements are history and its balance ends at the
-- "Saldo actual" of the Cuentas sheet. history_from is not set: a sheet may hold only part of the
-- history, and card cycles must not take it as complete.
--
-- A movement already in YBank (same account, date, type and amount, or this same import done
-- before) is reported and skipped, so uploading the same file twice duplicates nothing. Bad data
-- (unknown account, date, type, amount or category) is reported at its row and nothing is created.

-- 'import': who created a movement (doc 06 §5.8), so its receipt can say it came from a file.
ALTER TABLE public.transactions DROP CONSTRAINT transactions_origin_check;
ALTER TABLE public.transactions ADD CONSTRAINT transactions_origin_check
  CHECK (origin = ANY (ARRAY['manual', 'email_auto', 'email_reviewed', 'adjustment', 'statement', 'scheduled', 'import']));

-- Moves an account's opening balance by -p_net and its current balance with it, so a movement just
-- recorded as history leaves the balance where it was (current = opening + movements still holds).
-- Balances are guarded against direct updates (guard_account_balances), so this runs as the owner;
-- it only works inside import_workbook, which sets ybank.import_history for its own transaction
-- (a request from the app cannot set it), and only on the caller's own account.
CREATE FUNCTION public.import_shift_opening(p_account_id uuid, p_net numeric)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF coalesce(current_setting('ybank.import_history', true), '') <> 'on' THEN
    PERFORM public.app_error('ybank.import_history_only', 'Solo la importación puede mover el saldo inicial', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  UPDATE public.accounts
  SET initial_balance = initial_balance - round(p_net, 2),
      current_balance = current_balance - round(p_net, 2)
  WHERE id = p_account_id AND user_id = auth.uid();
  IF NOT FOUND THEN
    PERFORM public.app_error('ybank.account_not_found', 'Cuenta no encontrada', '{}'::jsonb, 'no_data_found');
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.import_shift_opening(uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_shift_opening(uuid, numeric) TO authenticated;

-- The id of an imported movement: the same row of the same file gets the same id, so importing it
-- again finds it. p_index tells apart identical movements of one account in the file.
CREATE FUNCTION public.import_movement_client_id(p_user uuid, p_account uuid, p_date date, p_type text,
                                                 p_amount numeric, p_description text, p_index integer)
RETURNS uuid
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT md5(
    'ybank:import:' || p_user::text || ':' || p_account::text || ':' || p_date::text || ':' || p_type || ':'
    || round(p_amount, 2)::text || ':' || lower(btrim(coalesce(p_description, ''))) || ':' || p_index::text
  )::uuid
$$;

CREATE FUNCTION public.import_workbook(p_accounts jsonb, p_movements jsonb, p_dry_run boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_today date := public.today_rd();
  v_accounts jsonb := coalesce(p_accounts, '[]'::jsonb);
  v_movements jsonb := coalesce(p_movements, '[]'::jsonb);
  v_acc_result jsonb := NULL;
  v_errors jsonb := '[]'::jsonb;
  v_rows jsonb := '[]'::jsonb;        -- one entry per movement row: where it goes and what happens
  v_effects jsonb := '[]'::jsonb;
  v_row jsonb;
  v_n integer;
  v_pos integer;
  v_row_errors integer;
  v_name text;
  v_date date;
  v_type text;
  v_amount numeric;
  v_description text;
  v_category_text text;
  v_category uuid;
  v_category_type text;
  v_file_rows integer[];
  v_existing uuid[];
  v_target text;                      -- 'file:<index into p_accounts>' or the existing account id
  v_account uuid;
  v_acc record;
  v_anchor date;
  v_claimed uuid[] := ARRAY[]::uuid[];
  v_seen text[] := ARRAY[]::text[];   -- account|date|type|amount|description of earlier rows
  v_occurrence integer;
  v_client uuid;
  v_match uuid;
  v_status text;
  v_created_accounts jsonb := '[]'::jsonb;
  v_created integer := 0;
  v_history integer := 0;
  v_new integer := 0;
  v_exists integer := 0;
  v_tx uuid;
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  IF jsonb_typeof(v_accounts) IS DISTINCT FROM 'array' OR jsonb_typeof(v_movements) IS DISTINCT FROM 'array'
     OR jsonb_array_length(v_accounts) + jsonb_array_length(v_movements) = 0 THEN
    PERFORM public.app_error('ybank.import_workbook_empty', 'El archivo no tiene cuentas ni movimientos', '{}'::jsonb, 'check_violation');
  END IF;
  IF jsonb_array_length(v_movements) > 2000 THEN
    PERFORM public.app_error('ybank.import_movements_too_many', 'El archivo puede tener hasta 2000 movimientos',
                             jsonb_build_object('max', 2000), 'check_violation');
  END IF;
  -- The same lock as import_accounts: two imports of one person at once would each miss the other's rows.
  PERFORM pg_advisory_xact_lock(hashtext('import_accounts:' || v_user::text));

  -- Accounts sheet: every rule stays in import_accounts; its errors are marked as from that sheet.
  IF jsonb_array_length(v_accounts) > 0 THEN
    v_acc_result := public.import_accounts(v_accounts, true);
    SELECT coalesce(jsonb_agg(e || jsonb_build_object('sheet', 'accounts')), '[]'::jsonb) INTO v_errors
    FROM jsonb_array_elements(v_acc_result->'errors') e;
  END IF;

  -- Movements sheet: validate every row and decide where it goes.
  FOR v_row, v_pos IN SELECT r.value, r.ordinality FROM jsonb_array_elements(v_movements) WITH ORDINALITY r LOOP
    v_row_errors := jsonb_array_length(v_errors);
    v_n := coalesce(nullif(v_row->>'row', '')::integer, v_pos::integer + 1);
    v_name := nullif(btrim(v_row->>'account'), '');
    v_type := nullif(btrim(v_row->>'type'), '');
    v_description := left(btrim(coalesce(v_row->>'description', '')), 500);
    v_category_text := nullif(btrim(v_row->>'category'), '');
    v_date := NULL; v_amount := NULL; v_category := NULL; v_category_type := NULL; v_target := NULL;
    v_account := NULL; v_status := NULL;

    -- The account: a row of the Cuentas sheet first, then one the person already has. A name that
    -- fits two accounts is asked about, not guessed.
    IF v_name IS NULL THEN
      v_errors := v_errors || jsonb_build_object('sheet', 'movements', 'row', v_n, 'field', 'account', 'code', 'ybank.import_movement_account_required');
    ELSE
      SELECT array_agg(a.ordinality::integer - 1) INTO v_file_rows
      FROM jsonb_array_elements(v_accounts) WITH ORDINALITY a
      WHERE lower(btrim(a.value->>'name')) = lower(v_name);
      IF coalesce(array_length(v_file_rows, 1), 0) = 1 THEN
        v_target := 'file:' || v_file_rows[1];
      ELSIF coalesce(array_length(v_file_rows, 1), 0) > 1 THEN
        v_errors := v_errors || jsonb_build_object('sheet', 'movements', 'row', v_n, 'field', 'account',
                                                   'code', 'ybank.import_movement_account_ambiguous', 'params', jsonb_build_object('account', v_name));
      ELSE
        SELECT array_agg(a.id) INTO v_existing FROM public.accounts a
        WHERE a.user_id = v_user AND a.is_active AND lower(a.name) = lower(v_name);
        IF coalesce(array_length(v_existing, 1), 0) = 1 THEN
          v_account := v_existing[1];
          v_target := v_account::text;
        ELSIF coalesce(array_length(v_existing, 1), 0) > 1 THEN
          v_errors := v_errors || jsonb_build_object('sheet', 'movements', 'row', v_n, 'field', 'account',
                                                     'code', 'ybank.import_movement_account_ambiguous', 'params', jsonb_build_object('account', v_name));
        ELSE
          v_errors := v_errors || jsonb_build_object('sheet', 'movements', 'row', v_n, 'field', 'account',
                                                     'code', 'ybank.import_movement_account_unknown', 'params', jsonb_build_object('account', v_name));
        END IF;
      END IF;
    END IF;

    -- The date as the screen sends it (YYYY-MM-DD); nothing after today.
    IF coalesce(btrim(v_row->>'date'), '') ~ '^\d{4}-\d{2}-\d{2}$' THEN
      BEGIN
        v_date := (btrim(v_row->>'date'))::date;
      EXCEPTION WHEN OTHERS THEN
        v_date := NULL;
      END;
    END IF;
    IF v_date IS NULL THEN
      v_errors := v_errors || jsonb_build_object('sheet', 'movements', 'row', v_n, 'field', 'date', 'code', 'ybank.import_date_invalid');
    ELSIF v_date > v_today THEN
      v_errors := v_errors || jsonb_build_object('sheet', 'movements', 'row', v_n, 'field', 'date', 'code', 'ybank.import_date_future');
      v_date := NULL;
    END IF;

    -- Income or expense only: a transfer needs both of its accounts and its tax, which a sheet row
    -- does not carry.
    IF v_type IS NULL OR v_type NOT IN ('income', 'expense') THEN
      v_errors := v_errors || jsonb_build_object('sheet', 'movements', 'row', v_n, 'field', 'type', 'code', 'ybank.import_movement_type_invalid');
      v_type := NULL;
    END IF;

    IF coalesce(btrim(v_row->>'amount'), '') ~ '^\d+(\.\d+)?$' AND round((btrim(v_row->>'amount'))::numeric, 2) > 0 THEN
      v_amount := round((btrim(v_row->>'amount'))::numeric, 2);
    ELSE
      v_errors := v_errors || jsonb_build_object('sheet', 'movements', 'row', v_n, 'field', 'amount', 'code', 'ybank.import_amount_invalid');
    END IF;

    -- Category: optional; by the id the screen resolved, or by its name. It must be the person's or
    -- a system one, and of the movement's type.
    IF nullif(btrim(v_row->>'category_id'), '') IS NOT NULL THEN
      SELECT c.id, c.type::text INTO v_category, v_category_type FROM public.categories c
      WHERE c.id::text = btrim(v_row->>'category_id') AND (c.user_id IS NULL OR c.user_id = v_user);
    ELSIF v_category_text IS NOT NULL THEN
      SELECT c.id, c.type::text INTO v_category, v_category_type FROM public.categories c
      WHERE lower(c.name) = lower(v_category_text) AND (c.user_id IS NULL OR c.user_id = v_user)
        AND (v_type IS NULL OR c.type IS NULL OR c.type::text = v_type)
      ORDER BY (c.user_id IS NOT NULL) DESC
      LIMIT 1;
    END IF;
    IF (nullif(btrim(v_row->>'category_id'), '') IS NOT NULL OR v_category_text IS NOT NULL) AND v_category IS NULL THEN
      v_errors := v_errors || jsonb_build_object('sheet', 'movements', 'row', v_n, 'field', 'category', 'code', 'ybank.import_category_unknown',
                                                 'params', jsonb_build_object('category', coalesce(v_category_text, '')));
    ELSIF v_category IS NOT NULL AND v_type IS NOT NULL AND v_category_type IS NOT NULL AND v_category_type <> v_type THEN
      v_errors := v_errors || jsonb_build_object('sheet', 'movements', 'row', v_n, 'field', 'category', 'code', 'ybank.import_category_type');
      v_category := NULL;
    END IF;

    IF jsonb_array_length(v_errors) = v_row_errors THEN
      -- Identical rows of one account are told apart by their order, for their ids.
      v_occurrence := (SELECT count(*) FROM unnest(v_seen) s
                       WHERE s = v_target || '|' || v_date || '|' || v_type || '|' || v_amount || '|' || lower(v_description))::integer;
      v_seen := v_seen || (v_target || '|' || v_date || '|' || v_type || '|' || v_amount || '|' || lower(v_description));

      IF v_account IS NULL THEN
        v_status := 'history';    -- an account of this file: its balance is the one typed in Cuentas
      ELSE
        -- The same anchor statements use (it honours history_from).
        v_anchor := public.account_balance_anchor(v_account);

        -- Already in YBank: this same row imported before, or an equal movement nobody claimed yet.
        v_client := public.import_movement_client_id(v_user, v_account, v_date, v_type, v_amount, v_description, v_occurrence);
        SELECT t.id INTO v_match FROM public.transactions t WHERE t.id = v_client AND t.user_id = v_user;
        IF v_match IS NULL THEN
          SELECT t.id INTO v_match FROM public.transactions t
          WHERE t.user_id = v_user AND t.account_id = v_account AND t.date = v_date AND t.type::text = v_type
            AND t.amount = v_amount AND NOT t.is_balance_adjustment AND t.id <> ALL (v_claimed)
          ORDER BY t.created_at
          LIMIT 1;
        END IF;
        IF v_match IS NOT NULL THEN
          v_claimed := v_claimed || v_match;
          v_status := 'exists';
        ELSIF v_date <= v_anchor THEN
          v_status := 'history';
        ELSE
          v_status := 'new';
        END IF;
      END IF;

      v_rows := v_rows || jsonb_build_object(
        'row', v_n, 'target', v_target, 'accountId', v_account, 'date', v_date, 'type', v_type,
        'amount', v_amount, 'description', v_description, 'categoryId', v_category,
        'occurrence', v_occurrence, 'status', v_status);
    END IF;
  END LOOP;

  SELECT count(*) FILTER (WHERE r->>'status' = 'history'), count(*) FILTER (WHERE r->>'status' = 'new'),
         count(*) FILTER (WHERE r->>'status' = 'exists')
  INTO v_history, v_new, v_exists
  FROM jsonb_array_elements(v_rows) r;

  -- What each account already in YBank looks like after the import: only new movements move it.
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'accountId', a.id, 'name', a.name, 'type', a.type, 'currency', a.currency,
           'balanceBefore', to_char(a.current_balance, 'FM999999999990.00'),
           'balanceAfter', to_char(a.current_balance + x.net, 'FM999999999990.00'),
           'availableBefore', CASE WHEN a.type = 'credit_card' THEN to_char(a.current_balance + coalesce(a.credit_limit, 0), 'FM999999999990.00') END,
           'availableAfter', CASE WHEN a.type = 'credit_card' THEN to_char(a.current_balance + x.net + coalesce(a.credit_limit, 0), 'FM999999999990.00') END,
           'newCount', x.new_count, 'historyCount', x.history_count, 'existsCount', x.exists_count)
         ORDER BY a.name), '[]'::jsonb)
  INTO v_effects
  FROM (
    SELECT (r->>'accountId')::uuid AS account_id,
           coalesce(sum(CASE WHEN r->>'status' = 'new' THEN
                          CASE WHEN r->>'type' = 'income' THEN (r->>'amount')::numeric ELSE -(r->>'amount')::numeric END END), 0) AS net,
           count(*) FILTER (WHERE r->>'status' = 'new') AS new_count,
           count(*) FILTER (WHERE r->>'status' = 'history') AS history_count,
           count(*) FILTER (WHERE r->>'status' = 'exists') AS exists_count
    FROM jsonb_array_elements(v_rows) r
    WHERE r->>'accountId' IS NOT NULL
    GROUP BY 1
  ) x JOIN public.accounts a ON a.id = x.account_id;

  IF jsonb_array_length(v_errors) > 0 OR p_dry_run THEN
    RETURN jsonb_build_object(
      'ok', jsonb_array_length(v_errors) = 0, 'errors', v_errors,
      'accounts', jsonb_build_object('count', jsonb_array_length(v_accounts), 'created', '[]'::jsonb),
      'movements', jsonb_build_object('count', jsonb_array_length(v_movements), 'history', v_history, 'new', v_new,
                                      'exists', v_exists, 'created', 0),
      'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('row', r->'row', 'status', r->'status')), '[]'::jsonb)
               FROM jsonb_array_elements(v_rows) r),
      'effects', v_effects);
  END IF;

  -- Everything is valid: create the accounts, then the movements. A failure rolls back all of it.
  IF jsonb_array_length(v_accounts) > 0 THEN
    v_acc_result := public.import_accounts(v_accounts, false);
    IF NOT (v_acc_result->>'ok')::boolean THEN
      -- Something changed since the preview (another import at the same time): report it, create nothing.
      PERFORM public.app_error('ybank.import_changed', 'Algo cambió mientras importabas: vuelve a subir el archivo', '{}'::jsonb, 'serialization_failure');
    END IF;
    -- Every row was valid, so the accounts were created in the order of the sheet.
    v_created_accounts := v_acc_result->'created';
  END IF;

  PERFORM set_config('ybank.origin', 'import', true);
  PERFORM set_config('ybank.import_history', 'on', true);

  FOR v_row IN SELECT r.value FROM jsonb_array_elements(v_rows) r ORDER BY (r.value->>'date'), (r.value->>'row')::integer LOOP
    CONTINUE WHEN v_row->>'status' = 'exists';
    IF v_row->>'target' LIKE 'file:%' THEN
      v_account := (v_created_accounts->>(substr(v_row->>'target', 6)::integer))::uuid;
    ELSE
      v_account := (v_row->>'accountId')::uuid;
    END IF;
    SELECT a.type::text AS type INTO v_acc FROM public.accounts a WHERE a.id = v_account;

    v_tx := public.save_transaction(jsonb_build_object(
      'client_id', public.import_movement_client_id(v_user, v_account, (v_row->>'date')::date, v_row->>'type',
                                                    (v_row->>'amount')::numeric, v_row->>'description', (v_row->>'occurrence')::integer),
      'account_id', v_account,
      'type', v_row->>'type',
      'amount', v_row->>'amount',
      'date', v_row->>'date',
      'description', v_row->>'description',
      'category_id', v_row->>'categoryId',
      'payment_method', CASE v_acc.type WHEN 'credit_card' THEN 'card' WHEN 'cash' THEN 'cash' ELSE 'transfer' END));

    IF v_row->>'status' = 'history' THEN
      PERFORM public.import_shift_opening(v_account,
        CASE WHEN v_row->>'type' = 'income' THEN (v_row->>'amount')::numeric ELSE -(v_row->>'amount')::numeric END);
    END IF;
    v_created := v_created + 1;
  END LOOP;

  PERFORM set_config('ybank.import_history', 'off', true);
  PERFORM set_config('ybank.origin', '', true);

  RETURN jsonb_build_object(
    'ok', true, 'errors', '[]'::jsonb,
    'accounts', jsonb_build_object('count', jsonb_array_length(v_created_accounts), 'created', v_created_accounts),
    'movements', jsonb_build_object('count', jsonb_array_length(v_movements), 'history', v_history, 'new', v_new,
                                    'exists', v_exists, 'created', v_created),
    'rows', (SELECT coalesce(jsonb_agg(jsonb_build_object('row', r->'row', 'status', r->'status')), '[]'::jsonb)
             FROM jsonb_array_elements(v_rows) r),
    'effects', v_effects);
END $$;

REVOKE ALL ON FUNCTION public.import_workbook(jsonb, jsonb, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_workbook(jsonb, jsonb, boolean) TO authenticated;
