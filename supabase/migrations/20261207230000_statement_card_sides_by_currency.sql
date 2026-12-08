-- Statements, phase B (docs/propuestas/importar-estados-de-cuenta.md §8): the cut-off of a dual-currency
-- card read from its PDF.
--
-- A dual card's statement (LAFISE) brings both currencies, and the reader makes one statement per
-- currency. The reader cannot know which side of the YBank card is the primary one (the person may
-- have created it in pesos or in dollars), so cardStatement now speaks in the statement's terms:
-- "Primary" is the statement's own currency and "Secondary" the other one. Here, where the account
-- is known, they are put on the card's sides: imported on the secondary account, they are swapped.
-- Importing both currencies of the same statement records the same cut-off once (record_card_statement
-- upserts by card and date). No balance changes.

CREATE OR REPLACE FUNCTION public.statement_apply(p_statement jsonb, p_decisions jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_currency text := nullif(trim(p_statement->>'currency'), '');
  v_format text := nullif(trim(p_statement->>'sourceFormat'), '');
  v_period_start date := nullif(p_statement->>'periodStart', '')::date;
  v_period_end date := nullif(p_statement->>'periodEnd', '')::date;
  v_opening numeric := nullif(p_statement->>'openingBalance', '')::numeric;
  v_closing numeric := nullif(p_statement->>'closingBalance', '')::numeric;
  v_bank_id text := nullif(trim(p_statement->>'bankId'), '');
  v_last4 text := nullif(trim(p_statement->>'last4'), '');
  v_req_account uuid := coalesce(nullif(p_decisions->>'accountId', '')::uuid, nullif(p_statement->>'accountId', '')::uuid);
  v_account uuid;
  v_acc record;
  v_preview jsonb;
  v_accept jsonb := coalesce(p_decisions->'acceptLines', '[]'::jsonb);
  v_item jsonb;
  v_idx integer;
  v_line jsonb;
  v_client_id uuid;
  v_cat_id uuid;
  v_desc text;
  v_existed boolean;
  v_tx_id uuid;
  v_tx_ids uuid[] := ARRAY[]::uuid[];
  v_added_count integer := 0;
  v_matched_count integer := 0;
  v_import_id uuid;
  v_bal_raw numeric;
  v_bal_after numeric;
  v_card_stmt jsonb := p_statement->'cardStatement';
  v_is_secondary_side boolean;
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;

  IF v_format IS NULL OR v_format NOT IN ('pdf', 'xlsx', 'xls', 'csv')
     OR v_currency IS NULL OR v_currency NOT IN ('DOP', 'USD')
     OR v_period_start IS NULL OR v_period_end IS NULL OR v_period_end < v_period_start
     OR jsonb_typeof(v_accept) <> 'array' THEN
    PERFORM public.app_error('ybank.statement_invalid', 'Los datos del estado de cuenta no son válidos', '{}'::jsonb, 'check_violation');
  END IF;

  SELECT r.id, r.name, r.type, r.currency, r.last_4_digits INTO v_acc
  FROM public.statement_resolve_account(v_req_account, v_last4, v_bank_id, v_currency) r;

  IF v_acc.id IS NULL THEN
    PERFORM public.app_error('ybank.account_not_found', 'Cuenta no encontrada para este estado de cuenta', '{}'::jsonb, 'no_data_found');
  END IF;
  IF v_acc.currency <> v_currency THEN
    PERFORM public.app_error(
      'ybank.statement_currency_mismatch',
      format('El estado está en %s pero la cuenta seleccionada está en %s', v_currency, v_acc.currency),
      jsonb_build_object('statementCurrency', v_currency, 'accountCurrency', v_acc.currency),
      'check_violation'
    );
  END IF;
  v_account := v_acc.id;

  -- Run preview first to validate line payloads and compute accurate matched counts.
  v_preview := public.statement_preview(p_statement || jsonb_build_object('accountId', v_account));
  v_matched_count := coalesce((v_preview->'summary'->>'matchedCount')::integer, 0)
                   + coalesce((v_preview->'summary'->>'matchedTaxCount')::integer, 0);

  PERFORM set_config('ybank.origin', 'statement', true);

  FOR v_item IN SELECT value FROM jsonb_array_elements(v_accept)
  LOOP
    v_idx := (v_item->>'index')::integer;
    SELECT l INTO v_line
    FROM jsonb_array_elements(v_preview->'lines') l
    WHERE (l->>'index')::integer = v_idx;

    IF v_line IS NULL THEN
      PERFORM public.app_error(
        'ybank.statement_line_not_found',
        format('La línea %s no existe en este estado de cuenta', v_idx),
        jsonb_build_object('index', v_idx),
        'no_data_found'
      );
    END IF;

    v_cat_id := nullif(v_item->>'categoryId', '')::uuid;
    IF NOT public.is_usable_category(v_cat_id) THEN
      PERFORM public.app_error('ybank.category_not_found', 'Categoría no válida', '{}'::jsonb, 'no_data_found');
    END IF;

    v_client_id := (v_line->>'clientId')::uuid;
    SELECT EXISTS (
      SELECT 1 FROM public.transactions t WHERE t.id = v_client_id AND t.user_id = v_user
    ) INTO v_existed;

    v_desc := coalesce(nullif(trim(v_item->>'description'), ''), nullif(trim(v_line->>'description'), ''), 'Movimiento de estado');

    v_tx_id := public.save_transaction(jsonb_build_object(
      'client_id', v_client_id,
      'type', CASE WHEN v_line->>'direction' = 'debit' THEN 'expense' ELSE 'income' END,
      'account_id', v_account,
      'amount', (v_line->>'amount')::numeric,
      'date', v_line->>'date',
      'description', v_desc,
      'category_id', v_cat_id,
      'payment_method', CASE WHEN v_acc.type = 'credit_card' THEN 'card' ELSE 'transfer' END
    ));

    IF NOT v_existed THEN
      v_added_count := v_added_count + 1;
      v_tx_ids := array_append(v_tx_ids, v_tx_id);
    END IF;
  END LOOP;

  PERFORM set_config('ybank.origin', '', true);

  IF v_acc.type = 'credit_card' AND v_card_stmt IS NOT NULL AND jsonb_typeof(v_card_stmt) = 'object'
     AND coalesce((p_decisions->>'recordCardStatement')::boolean, true) THEN
    -- "Primary" is the statement's currency: on the card's secondary (linked) side it is the card's
    -- secondary amount.
    v_is_secondary_side := EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = v_account AND a.linked_card_id IS NOT NULL);
    PERFORM public.record_card_statement(jsonb_build_object(
      'card_id', v_account,
      'cutoff_date', nullif(v_card_stmt->>'cutoffDate', ''),
      'statement_balance_primary', nullif(v_card_stmt->>CASE WHEN v_is_secondary_side THEN 'statementBalanceSecondary' ELSE 'statementBalancePrimary' END, ''),
      'statement_balance_secondary', nullif(v_card_stmt->>CASE WHEN v_is_secondary_side THEN 'statementBalancePrimary' ELSE 'statementBalanceSecondary' END, ''),
      'minimum_payment_primary', nullif(v_card_stmt->>CASE WHEN v_is_secondary_side THEN 'minimumPaymentSecondary' ELSE 'minimumPaymentPrimary' END, ''),
      'minimum_payment_secondary', nullif(v_card_stmt->>CASE WHEN v_is_secondary_side THEN 'minimumPaymentPrimary' ELSE 'minimumPaymentSecondary' END, ''),
      'source', 'statement'
    ));
  END IF;

  INSERT INTO public.statement_imports (
    user_id, account_id, bank_code, source_format, period_start, period_end,
    opening_balance, closing_balance, currency, status, lines_added, lines_matched, applied_at
  ) VALUES (
    v_user, v_account, v_bank_id, v_format, v_period_start, v_period_end,
    v_opening, v_closing, v_currency, 'applied', v_added_count, v_matched_count, now()
  )
  RETURNING id INTO v_import_id;

  v_bal_raw := round(public.account_balance_at(v_account, v_period_end), 2);
  v_bal_after := CASE WHEN v_acc.type = 'credit_card' THEN -v_bal_raw ELSE v_bal_raw END;

  RETURN jsonb_build_object(
    'importId', v_import_id,
    'accountId', v_account,
    'addedCount', v_added_count,
    'transactionIds', to_jsonb(v_tx_ids),
    'balanceAfter', v_bal_after
  );
END $function$;

REVOKE ALL ON FUNCTION public.statement_apply(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.statement_apply(jsonb, jsonb) TO authenticated;
