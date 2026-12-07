-- Import several accounts at once from the template (docs/propuestas/importar-cuentas.md; owner's
-- decisions of 2026-12-07).
--
-- The screen reads the spreadsheet and sends its rows; every rule lives here so the preview and the
-- import cannot disagree (doc 04): the preview calls this with p_dry_run. Nothing is created unless
-- every row is valid, and then all of them are created in this one transaction.
--
-- Each row becomes an account whose current balance is its opening balance: no movement is made up.
-- Colours and text theme come from the bank; the card design is random. A debit card is digits only.
-- A row equal to an account the person already has (same name, currency, bank, type and last four
-- digits) is reported, so importing the same file twice duplicates nothing.

CREATE FUNCTION public.import_accounts(p_rows jsonb, p_dry_run boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_cash_bank uuid;
  v_row jsonb;
  v_n integer;
  v_errors jsonb := '[]'::jsonb;
  v_valid jsonb := '[]'::jsonb;
  v_ids jsonb := '[]'::jsonb;
  v_seen_digits text[] := '{}';   -- currency:last4 used by earlier rows of the file
  v_seen_rows text[] := '{}';     -- identity of earlier rows of the file
  v_row_errors integer;
  v_name text;
  v_type text;
  v_currency text;
  v_bank_name text;
  v_bank public.institutions%ROWTYPE;
  v_last4 text;
  v_debit text;
  v_balance numeric;
  v_limit numeric;
  v_available numeric;
  v_cutoff integer;
  v_payoff integer;
  v_identity text;
  v_digits text;
  v_id uuid;
  v_patterns text[] := ARRAY(SELECT unnest(enum_range(NULL::public.custom_pattern))::text);
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(p_rows) = 0 OR jsonb_array_length(p_rows) > 100 THEN
    PERFORM public.app_error('ybank.import_rows_invalid', 'El archivo debe tener entre 1 y 100 cuentas', '{}'::jsonb, 'check_violation');
  END IF;
  -- Two imports of the same person at once would each miss the other's accounts as duplicates.
  PERFORM pg_advisory_xact_lock(hashtext('import_accounts:' || v_user::text));

  -- The cash "bank", found by name like the cash account of a new profile.
  SELECT i.id INTO v_cash_bank FROM public.institutions i WHERE i.name = 'Efectivo / Cartera' LIMIT 1;

  FOR v_row, v_n IN SELECT r.value, r.ordinality FROM jsonb_array_elements(p_rows) WITH ORDINALITY r LOOP
    v_row_errors := jsonb_array_length(v_errors);
    -- The spreadsheet row the person sees; by default, the one after the header.
    v_n := coalesce(nullif(v_row->>'row', '')::integer, v_n::integer + 1);
    v_name := nullif(btrim(v_row->>'name'), '');
    v_type := nullif(btrim(v_row->>'type'), '');
    v_currency := upper(nullif(btrim(v_row->>'currency'), ''));
    v_bank_name := nullif(btrim(v_row->>'institution'), '');
    v_last4 := nullif(btrim(v_row->>'last4'), '');
    v_debit := nullif(btrim(v_row->>'debit_last4'), '');
    v_bank := NULL;
    v_balance := NULL; v_limit := NULL; v_available := NULL; v_cutoff := NULL; v_payoff := NULL;

    IF v_name IS NULL THEN
      v_errors := v_errors || jsonb_build_object('row', v_n, 'field', 'name', 'code', 'ybank.name_required');
    END IF;
    IF v_type IS NULL OR v_type NOT IN (SELECT unnest(enum_range(NULL::public.account_type))::text) THEN
      v_errors := v_errors || jsonb_build_object('row', v_n, 'field', 'type', 'code', 'ybank.import_type_invalid');
      v_type := NULL;
    END IF;
    IF v_currency IS NULL OR v_currency NOT IN ('DOP', 'USD') THEN
      v_errors := v_errors || jsonb_build_object('row', v_n, 'field', 'currency', 'code', 'ybank.import_currency_invalid');
      v_currency := NULL;
    END IF;

    -- Bank: by its name, as the template's list writes it. Cash has none to choose.
    IF v_type = 'cash' THEN
      SELECT * INTO v_bank FROM public.institutions i WHERE i.id = v_cash_bank;
    ELSIF v_bank_name IS NULL THEN
      v_errors := v_errors || jsonb_build_object('row', v_n, 'field', 'institution', 'code', 'ybank.institution_required');
    ELSE
      SELECT * INTO v_bank FROM public.institutions i WHERE lower(i.name) = lower(v_bank_name) LIMIT 1;
      IF NOT FOUND THEN
        v_errors := v_errors || jsonb_build_object('row', v_n, 'field', 'institution', 'code', 'ybank.import_bank_unknown',
                                                   'params', jsonb_build_object('bank', v_bank_name));
      END IF;
    END IF;

    IF v_last4 IS NOT NULL AND v_last4 !~ '^\d{4}$' THEN
      v_errors := v_errors || jsonb_build_object('row', v_n, 'field', 'last4', 'code', 'ybank.last4_required');
      v_last4 := NULL;
    END IF;
    IF v_debit IS NOT NULL THEN
      IF v_type IS NOT NULL AND v_type NOT IN ('savings', 'checking') THEN
        v_errors := v_errors || jsonb_build_object('row', v_n, 'field', 'debit_last4', 'code', 'ybank.debit_card_account_type');
        v_debit := NULL;
      ELSIF v_debit !~ '^\d{4}$' THEN
        v_errors := v_errors || jsonb_build_object('row', v_n, 'field', 'debit_last4', 'code', 'ybank.last4_required');
        v_debit := NULL;
      END IF;
    END IF;

    -- Money: a plain number (the screen sends what the cell holds); rounded to cents here.
    IF v_type = 'credit_card' THEN
      IF coalesce(btrim(v_row->>'credit_limit'), '') ~ '^-?\d+(\.\d+)?$' AND (v_row->>'credit_limit')::numeric > 0 THEN
        v_limit := round((v_row->>'credit_limit')::numeric, 2);
      ELSE
        v_errors := v_errors || jsonb_build_object('row', v_n, 'field', 'credit_limit', 'code', 'ybank.credit_limit_required');
      END IF;
      IF coalesce(btrim(v_row->>'available'), '') ~ '^-?\d+(\.\d+)?$' THEN
        v_available := round((v_row->>'available')::numeric, 2);
      ELSE
        v_errors := v_errors || jsonb_build_object('row', v_n, 'field', 'available', 'code', 'ybank.import_amount_invalid');
      END IF;
      IF nullif(btrim(v_row->>'cutoff_day'), '') IS NOT NULL THEN
        IF btrim(v_row->>'cutoff_day') ~ '^\d{1,2}$' AND (v_row->>'cutoff_day')::integer BETWEEN 1 AND 31 THEN
          v_cutoff := (v_row->>'cutoff_day')::integer;
        ELSE
          v_errors := v_errors || jsonb_build_object('row', v_n, 'field', 'cutoff_day', 'code', 'ybank.import_day_invalid');
        END IF;
      END IF;
      IF nullif(btrim(v_row->>'payoff_day'), '') IS NOT NULL THEN
        IF btrim(v_row->>'payoff_day') ~ '^\d{1,2}$' AND (v_row->>'payoff_day')::integer BETWEEN 1 AND 31 THEN
          v_payoff := (v_row->>'payoff_day')::integer;
        ELSE
          v_errors := v_errors || jsonb_build_object('row', v_n, 'field', 'payoff_day', 'code', 'ybank.import_day_invalid');
        END IF;
      END IF;
    ELSIF v_type IS NOT NULL THEN
      IF coalesce(btrim(v_row->>'balance'), '') ~ '^-?\d+(\.\d+)?$' THEN
        v_balance := round((v_row->>'balance')::numeric, 2);
      ELSE
        v_errors := v_errors || jsonb_build_object('row', v_n, 'field', 'balance', 'code', 'ybank.import_amount_invalid');
      END IF;
    END IF;

    -- The same account twice: already in YBank, or earlier in the file. Then its digits are not
    -- reported again as taken.
    IF v_name IS NOT NULL AND v_type IS NOT NULL AND v_currency IS NOT NULL AND (v_type = 'cash' OR v_bank.id IS NOT NULL) THEN
      v_identity := lower(v_name) || '|' || v_type || '|' || v_currency || '|' || coalesce(v_bank.id::text, '-') || '|' || coalesce(v_last4, '-');
      IF EXISTS (
        SELECT 1 FROM public.accounts a
        WHERE a.user_id = v_user AND a.is_active AND lower(a.name) = lower(v_name) AND a.type::text = v_type
          AND a.currency::text = v_currency AND a.institution_id IS NOT DISTINCT FROM v_bank.id
          AND a.last_4_digits IS NOT DISTINCT FROM v_last4) THEN
        v_errors := v_errors || jsonb_build_object('row', v_n, 'field', 'name', 'code', 'ybank.import_account_exists');
        CONTINUE;
      ELSIF v_identity = ANY (v_seen_rows) THEN
        v_errors := v_errors || jsonb_build_object('row', v_n, 'field', 'name', 'code', 'ybank.import_row_repeated');
        CONTINUE;
      END IF;
      v_seen_rows := v_seen_rows || v_identity;
    END IF;

    -- In one currency, digits must lead to a single account (ingestion matches by them).
    IF v_currency IS NOT NULL THEN
      FOREACH v_digits IN ARRAY ARRAY_REMOVE(ARRAY[v_last4, CASE WHEN v_debit IS DISTINCT FROM v_last4 THEN v_debit END], NULL) LOOP
        IF v_currency || ':' || v_digits = ANY (v_seen_digits)
           OR EXISTS (
             SELECT 1 FROM public.accounts a
             WHERE a.user_id = v_user AND a.is_active AND a.currency::text = v_currency
               AND (a.last_4_digits = v_digits
                    OR EXISTS (SELECT 1 FROM public.account_digit_aliases d WHERE d.account_id = a.id AND d.last4 = v_digits))) THEN
          v_errors := v_errors || jsonb_build_object('row', v_n,
            'field', CASE WHEN v_digits = v_last4 THEN 'last4' ELSE 'debit_last4' END,
            'code', 'ybank.account_digits_taken', 'params', jsonb_build_object('last4', v_digits));
        END IF;
        v_seen_digits := v_seen_digits || (v_currency || ':' || v_digits);
      END LOOP;
    END IF;

    IF jsonb_array_length(v_errors) = v_row_errors THEN
      v_valid := v_valid || jsonb_build_object(
        'name', v_name, 'type', v_type, 'currency', v_currency, 'institution_id', v_bank.id,
        'last_4_digits', v_last4, 'debit_last4', v_debit,
        'initial_balance', v_balance, 'credit_limit', v_limit, 'available_balance', v_available,
        'cutoff_day', v_cutoff, 'payoff_day', v_payoff,
        'color', coalesce(v_bank.brand_color_primary, '#0f172a'), 'color_secondary', v_bank.brand_color_secondary,
        'custom_text_theme', coalesce(v_bank.text_theme, 'light'));
    END IF;
  END LOOP;

  IF jsonb_array_length(v_errors) > 0 OR p_dry_run THEN
    RETURN jsonb_build_object('ok', jsonb_array_length(v_errors) = 0, 'errors', v_errors,
                              'count', jsonb_array_length(p_rows), 'created', '[]'::jsonb);
  END IF;

  -- Every row is valid: create them all. A failure here rolls back the whole import.
  FOR v_row IN SELECT value FROM jsonb_array_elements(v_valid) LOOP
    v_id := (public.save_account(v_row - 'debit_last4' || jsonb_build_object(
      'custom_pattern', v_patterns[1 + floor(random() * array_length(v_patterns, 1))::int],
      'card_base', (ARRAY['flat', 'gradient', 'textured'])[1 + floor(random() * 3)::int],
      'card_finish', (ARRAY['matte', 'metal', 'holo'])[1 + floor(random() * 3)::int],
      'card_shape_intensity', floor(random() * 3)::int))->>'id')::uuid;
    IF v_row->>'debit_last4' IS NOT NULL THEN
      PERFORM public.save_account_card(v_id, v_row->>'debit_last4');
    END IF;
    v_ids := v_ids || to_jsonb(v_id);
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'errors', '[]'::jsonb, 'count', jsonb_array_length(v_ids), 'created', v_ids);
END $$;

REVOKE ALL ON FUNCTION public.import_accounts(jsonb, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_accounts(jsonb, boolean) TO authenticated;
