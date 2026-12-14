-- Statement current balance (owner's decision 2026-12-11).
--
-- A bank statement carries two balances when the PDF is printed after the period ends:
--   * closingBalance: the balance at the end of the period (the running balance of the newest
--     movement). The history must land exactly on it, or the statement is refused.
--   * currentBalance: what the bank shows at the PDF's generation date ("Balance al 11-12-2026"),
--     after money moved in or out of the account outside the period.
-- QIK savings prints both; Popular's "BALANCE AL CORTE" is the period's closing balance, so it
-- brings no currentBalance.
--
-- The person's account must end up with the balance the bank shows today, so:
--   1) statement_new_account_proposal carries currentBalance/currentBalanceDate, so the screen can
--      show both figures before the account is created;
--   2) statement_apply applies decisions.currentBalance as a balance adjustment dated TODAY, for a
--      new account (right after its history) and for an existing one (right after the imported
--      lines). The person decides: the screen asks, and nothing is adjusted unless it is asked for;
--   3) statement_imports keeps what was confirmed, for the audit trail.

ALTER TABLE public.statement_imports
  ADD COLUMN IF NOT EXISTS current_balance numeric,
  ADD COLUMN IF NOT EXISTS current_balance_date date;

COMMENT ON COLUMN public.statement_imports.current_balance IS
  'The balance the person confirmed as the one the bank shows today (null when they did not say).';
COMMENT ON COLUMN public.statement_imports.current_balance_date IS
  'The day the bank reported that balance; the adjustment itself is always dated today.';

CREATE OR REPLACE FUNCTION public.statement_new_account_proposal(p_statement jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT jsonb_build_object(
    'name', btrim(coalesce(i.name, initcap(p_statement->>'bankId'), 'Cuenta') || coalesce(' ' || (p_statement->>'last4'), '')),
    'type', CASE WHEN p_statement->>'product' = 'credit_card' THEN 'credit_card' ELSE 'savings' END,
    'bankId', p_statement->>'bankId',
    'bankName', i.name,
    'institutionId', i.id,
    'currency', p_statement->>'currency',
    'last4', p_statement->>'last4',
    'openingBalance', public.statement_opening_balance(p_statement),
    'openingComputed', nullif(p_statement->>'openingBalance', '') IS NULL,
    'historyFrom', p_statement->>'periodStart',
    'creditLimit', p_statement->'cardStatement'->>'creditLimit',
    'cutoffDay', extract(day FROM nullif(p_statement->'cardStatement'->>'cutoffDate', '')::date)::int,
    'isDualCard', nullif(p_statement->'cardStatement'->>'statementBalanceSecondary', '') IS NOT NULL,
    'canCreate', nullif(p_statement->>'closingBalance', '') IS NOT NULL
                 AND public.statement_opening_balance(p_statement) IS NOT NULL
                 AND nullif(p_statement->'cardStatement'->>'statementBalanceSecondary', '') IS NULL,
    -- What the bank shows at the generation date, when the PDF prints it (QIK savings).
    'currentBalance', nullif(p_statement->>'currentBalance', ''),
    'currentBalanceDate', nullif(p_statement->>'currentBalanceDate', '')
  )
  FROM (SELECT 1) one
  LEFT JOIN public.institutions i ON i.bank_code = p_statement->>'bankId'
$function$;
REVOKE ALL ON FUNCTION public.statement_new_account_proposal(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.statement_new_account_proposal(jsonb) TO authenticated;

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
  v_join uuid;
  v_own uuid;
  v_other uuid;
  v_other_desc text;
  v_joined uuid[] := ARRAY[]::uuid[];
  v_joined_count integer := 0;
  v_card uuid;
  v_third boolean;
  v_principal numeric;
  v_rate numeric;
  v_kind text;
  v_included integer[] := ARRAY[]::integer[];
  v_included_count integer := 0;
  v_existed boolean;
  v_tx_id uuid;
  v_tx_ids uuid[] := ARRAY[]::uuid[];
  v_added_count integer := 0;
  v_matched_count integer := 0;
  v_import_id uuid;
  v_bal_raw numeric;
  v_bal_after numeric;
  v_card_stmt jsonb := p_statement->'cardStatement';
  v_new jsonb := p_decisions->'createAccount';
  v_created boolean := false;
  v_check numeric;
  v_email uuid := nullif(p_decisions->>'inboundEmailId', '')::uuid;
  v_remember boolean := coalesce((p_decisions->>'rememberDigits')::boolean, false);
  v_remembered text;
  v_pending_with_digits integer := 0;
  v_is_secondary_side boolean;
  -- What the bank shows today (the person confirmed it): an adjustment dated today.
  v_current_balance numeric := nullif(p_decisions->>'currentBalance', '')::numeric;
  v_current_balance_date date := nullif(p_decisions->>'currentBalanceDate', '')::date;
  v_balance_now numeric;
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

  -- No such account and the person chose to create it from this statement (phase D).
  IF v_acc.id IS NULL AND v_new IS NOT NULL AND jsonb_typeof(v_new) = 'object' THEN
    v_req_account := public.statement_create_account_from(v_user, p_statement, v_new);
    v_created := true;
    SELECT r.id, r.name, r.type, r.currency, r.last_4_digits INTO v_acc
    FROM public.statement_resolve_account(v_req_account, NULL, NULL, v_currency) r;
  END IF;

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

  -- "Remember these digits for this account" (phase D, owner 2026-12-09): the person said the
  -- statement is of an account they already have, whose digits changed (a new card, or the account
  -- number on a savings statement). They are kept as an alias, never as the current debit card, so
  -- the next statement and email find the account on their own. Digits of another active account in
  -- that currency are refused, as in the account editor. Already known digits: nothing to do.
  IF v_remember AND coalesce(v_last4 ~ '^\d{4}$', false)
     AND v_acc.last_4_digits IS DISTINCT FROM v_last4
     AND NOT EXISTS (SELECT 1 FROM public.account_digit_aliases d WHERE d.account_id = v_account AND d.last4 = v_last4) THEN
    IF EXISTS (
      SELECT 1 FROM public.accounts a
      WHERE a.user_id = v_user AND a.is_active AND a.id <> v_account AND a.currency::text = v_acc.currency
        AND (a.last_4_digits = v_last4
             OR EXISTS (SELECT 1 FROM public.account_digit_aliases d WHERE d.account_id = a.id AND d.last4 = v_last4))) THEN
      PERFORM public.app_error('ybank.account_digits_taken', format('Otra cuenta en esa moneda ya termina en %s', v_last4),
        jsonb_build_object('last4', v_last4), 'unique_violation');
    END IF;
    v_pending_with_digits := public.ingest_learn_digits(v_user, v_account, v_last4, 'statement');
    v_remembered := v_last4;
  END IF;

  -- Run preview first to validate line payloads and compute accurate matched counts.
  v_preview := public.statement_preview(p_statement || jsonb_build_object('accountId', v_account));
  -- A new account takes the whole statement as its history unless the screen chose line by line.
  IF v_created AND jsonb_array_length(v_accept) = 0 THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('index', (l->>'index')::integer)), '[]'::jsonb) INTO v_accept
    FROM jsonb_array_elements(v_preview->'lines') l WHERE l->>'status' = 'missing';
  END IF;
  v_matched_count := coalesce((v_preview->'summary'->>'matchedCount')::integer, 0)
                   + coalesce((v_preview->'summary'->>'matchedTaxCount')::integer, 0);

  PERFORM set_config('ybank.origin', 'statement', true);

  -- The tax line of a payment recorded below as a taxed transfer is inside that movement: it is
  -- never added on its own, even when the screen sent it too.
  SELECT coalesce(array_agg((l->>'taxLineIndex')::integer), ARRAY[]::integer[]) INTO v_included
  FROM jsonb_array_elements(v_accept) a
  JOIN jsonb_array_elements(v_preview->'lines') l ON (l->>'index')::integer = (a->>'index')::integer
  WHERE (nullif(a->>'cardAccountId', '') IS NOT NULL OR coalesce((a->>'thirdParty')::boolean, false))
    AND l->>'taxLineIndex' IS NOT NULL;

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

    -- A line inside the account's opening balance or latest adjustment is never added, whatever the
    -- screen sent. (A line already in YBank keeps the old path: its client_id finds the movement a
    -- previous apply created, so re-applying adds nothing.)
    IF v_idx = ANY(v_included) THEN
      v_included_count := v_included_count + 1;
      CONTINUE;
    END IF;

    IF v_line->>'status' = 'covered' THEN
      PERFORM public.app_error(
        'ybank.statement_line_covered',
        format('La línea %s ya está dentro del saldo de la cuenta', v_idx),
        jsonb_build_object('index', v_idx),
        'check_violation'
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
    v_join := nullif(v_item->>'joinTransactionId', '')::uuid;
    v_own := nullif(v_item->>'ownAccountId', '')::uuid;

    IF v_join IS NOT NULL THEN
      -- The other side is already in YBank (an income that arrived by email, say): it becomes this
      -- transfer. Nothing is added, and the other account keeps what it already had.
      IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(v_line->'joinCandidates', '[]'::jsonb)) c
                     WHERE (c->>'transactionId')::uuid = v_join) THEN
        PERFORM public.app_error('ybank.statement_join_not_candidate', 'Ese movimiento no corresponde a esta línea del estado',
          jsonb_build_object('index', v_idx), 'check_violation');
      END IF;
      IF v_join = ANY(v_joined) THEN
        PERFORM public.app_error('ybank.statement_join_twice', 'Ese movimiento ya se unió a otra línea del estado',
          jsonb_build_object('index', v_idx), 'check_violation');
      END IF;
      v_joined := array_append(v_joined, v_join);
      SELECT t.account_id, t.description INTO v_other, v_other_desc FROM public.transactions t WHERE t.id = v_join AND t.user_id = v_user;
      v_tx_id := public.save_transaction(jsonb_build_object(
        'id', v_join,
        'type', 'transfer',
        'account_id', CASE WHEN v_line->>'direction' = 'debit' THEN v_account ELSE v_other END,
        'transfer_to_account_id', CASE WHEN v_line->>'direction' = 'debit' THEN v_other ELSE v_account END,
        'amount', (v_line->>'amount')::numeric,
        'date', v_line->>'date',
        'description', coalesce(nullif(trim(v_item->>'description'), ''), nullif(trim(v_other_desc), ''), v_desc),
        'payment_method', 'transfer'
      ));
      v_joined_count := v_joined_count + 1;
      v_tx_ids := array_append(v_tx_ids, v_tx_id);
      CONTINUE;
    END IF;

    v_card := nullif(v_item->>'cardAccountId', '')::uuid;
    v_third := coalesce((v_item->>'thirdParty')::boolean, false);
    IF v_card IS NOT NULL OR v_third THEN
      -- A payment to one of the person's cards, or a transfer to someone else: a taxed transfer. Its
      -- amount is the payment; the DGII tax is either its own line (taxLineIndex, left out above) or
      -- inside this one (the payment is what, plus its tax, gives exactly this line).
      IF v_line->>'direction' IS DISTINCT FROM 'debit' THEN
        PERFORM public.app_error('ybank.statement_taxed_needs_debit', 'Solo una salida de dinero puede ser un pago a tarjeta o a otra persona',
          jsonb_build_object('index', v_idx), 'check_violation');
      END IF;
      IF v_card IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.accounts a
        WHERE a.id = v_card AND a.user_id = v_user AND a.is_active AND a.type = 'credit_card'
          AND a.id <> v_account AND a.currency::text = v_currency) THEN
        PERFORM public.app_error('ybank.statement_card_invalid', 'Elige una tarjeta tuya activa, en la misma moneda',
          jsonb_build_object('index', v_idx), 'check_violation');
      END IF;
      v_kind := CASE WHEN v_card IS NOT NULL THEN 'own_credit_card_payment' ELSE 'third_party' END;
      SELECT r.rate INTO v_rate FROM public.transfer_tax_rule((v_line->>'date')::date, v_kind) r;
      IF v_line->>'taxLineIndex' IS NOT NULL THEN
        v_principal := (v_line->>'amount')::numeric;
        -- The paired tax line must be this payment's tax under this kind's rule.
        IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_preview->'lines') t
                       WHERE (t->>'index')::integer = (v_line->>'taxLineIndex')::integer
                         AND round((t->>'amount')::numeric, 2) = round(v_principal * coalesce(v_rate, 0), 2)) THEN
          v_principal := NULL;
        END IF;
      ELSE
        v_principal := public.amount_before_transfer_tax((v_line->>'amount')::numeric, (v_line->>'date')::date, v_kind);
      END IF;
      IF v_principal IS NULL THEN
        PERFORM public.app_error('ybank.statement_tax_not_separable', 'No pudimos separar el impuesto de esta línea: agrégala como gasto',
          jsonb_build_object('index', v_idx), 'check_violation');
      END IF;
      v_tx_id := public.save_transaction(jsonb_build_object(
        'client_id', v_client_id,
        'type', 'transfer',
        'account_id', v_account,
        'transfer_to_account_id', v_card,
        'amount', v_principal,
        'date', v_line->>'date',
        'description', v_desc,
        'category_id', CASE WHEN v_third THEN v_cat_id END,
        'payment_method', 'transfer'
      ));
      -- The card was opened, or its balance adjusted, after that day: it already holds this payment.
      IF NOT v_existed AND v_card IS NOT NULL AND (v_line->>'date')::date <= public.account_balance_anchor(v_card) THEN
        UPDATE public.transactions SET covered_side = 'destination' WHERE id = v_tx_id;
      END IF;
      IF NOT v_existed THEN
        v_added_count := v_added_count + 1;
        v_tx_ids := array_append(v_tx_ids, v_tx_id);
      END IF;
      CONTINUE;
    END IF;

    IF v_own IS NOT NULL THEN
      -- "It went to (came from) an account of mine": a transfer. Cards are left out here: a card
      -- payment is taxed and the bank lists the tax on its own line.
      IF NOT EXISTS (SELECT 1 FROM public.accounts a
                     WHERE a.id = v_own AND a.user_id = v_user AND a.is_active AND a.id <> v_account
                       AND a.type <> 'credit_card' AND a.currency::text = v_currency) THEN
        PERFORM public.app_error('ybank.statement_own_account_invalid', 'Elige otra cuenta tuya activa, en la misma moneda',
          jsonb_build_object('index', v_idx), 'check_violation');
      END IF;
      v_tx_id := public.save_transaction(jsonb_build_object(
        'client_id', v_client_id,
        'type', 'transfer',
        'account_id', CASE WHEN v_line->>'direction' = 'debit' THEN v_account ELSE v_own END,
        'transfer_to_account_id', CASE WHEN v_line->>'direction' = 'debit' THEN v_own ELSE v_account END,
        'amount', (v_line->>'amount')::numeric,
        'date', v_line->>'date',
        'description', v_desc,
        'payment_method', 'transfer'
      ));
      -- The other account was opened, or its balance adjusted, after that day: its balance already
      -- holds this money, so its side does not move it again (transactions.covered_side).
      IF NOT v_existed AND (v_line->>'date')::date <= public.account_balance_anchor(v_own) THEN
        UPDATE public.transactions
        SET covered_side = CASE WHEN v_line->>'direction' = 'debit' THEN 'destination' ELSE 'source' END
        WHERE id = v_tx_id;
      END IF;
      IF NOT v_existed THEN
        v_added_count := v_added_count + 1;
        v_tx_ids := array_append(v_tx_ids, v_tx_id);
      END IF;
      CONTINUE;
    END IF;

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

  IF v_created THEN
    -- Its history must land exactly on the statement's closing balance, or nothing is kept.
    v_check := round(public.account_balance_at(v_account, v_period_end), 2);
    v_check := CASE WHEN v_acc.type = 'credit_card' THEN -v_check ELSE v_check END;
    IF v_check IS DISTINCT FROM round(v_closing, 2) THEN
      PERFORM public.app_error('ybank.statement_new_account_mismatch',
        format('La cuenta nueva quedaría en %s y el estado dice %s: no se creó', v_check, round(v_closing, 2)),
        jsonb_build_object('expected', round(v_closing, 2), 'got', v_check), 'check_violation');
    END IF;
  END IF;

  -- What the bank shows today (owner's decision 2026-12-11): an adjustment dated today, so the
  -- account is up to date and later emails continue from there. On a card it is the debt. The
  -- person chose it on the screen (a new account: with its history; an existing one: after the
  -- imported lines), so nothing is adjusted unless it was asked for.
  IF v_current_balance IS NOT NULL THEN
    PERFORM public.set_account_balance(v_account,
      CASE WHEN v_acc.type = 'credit_card' THEN -v_current_balance ELSE v_current_balance END);
  END IF;

  -- The statement arrived by email (phase F): its notice leaves the inbox with the import, and the
  -- next sweep deletes the raw email. Only the person's own pending statement notice.
  IF v_email IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.inbound_emails e
                   WHERE e.id = v_email AND e.user_id = v_user AND e.reason_code = 'statement_received') THEN
      PERFORM public.app_error('ybank.inbound_email_not_found', 'Correo no encontrado', jsonb_build_object('emailId', v_email), 'no_data_found');
    END IF;
    PERFORM public.resolve_inbound_email(v_email, 'dismissed', NULL);
  END IF;

  INSERT INTO public.statement_imports (
    user_id, account_id, bank_code, source_format, period_start, period_end,
    opening_balance, closing_balance, currency, status, lines_added, lines_matched, applied_at,
    current_balance, current_balance_date
  ) VALUES (
    v_user, v_account, v_bank_id, v_format, v_period_start, v_period_end,
    v_opening, v_closing, v_currency, 'applied', v_added_count, v_matched_count, now(),
    v_current_balance, v_current_balance_date
  )
  RETURNING id INTO v_import_id;

  v_bal_raw := round(public.account_balance_at(v_account, v_period_end), 2);
  v_bal_after := CASE WHEN v_acc.type = 'credit_card' THEN -v_bal_raw ELSE v_bal_raw END;
  -- What the account holds now: after today's adjustment, when there was one.
  SELECT a.current_balance INTO v_balance_now FROM public.accounts a WHERE a.id = v_account;

  RETURN jsonb_build_object(
    'importId', v_import_id,
    'createdAccountId', CASE WHEN v_created THEN v_account END,
    'accountId', v_account,
    'addedCount', v_added_count,
    'joinedCount', v_joined_count,
    'taxIncludedCount', v_included_count,
    'transactionIds', to_jsonb(v_tx_ids),
    'balanceAfter', v_bal_after,
    -- What the account holds now (after today's adjustment, when there was one).
    'balanceNow', v_balance_now,
    -- The digits kept for this account (rememberDigits), and how many pending emails use them:
    -- they stay in the inbox, now suggesting this account (owner's decision, 2026-12-01).
    'rememberedDigits', v_remembered,
    'pendingEmailsWithDigits', v_pending_with_digits
  );
END $function$;

REVOKE ALL ON FUNCTION public.statement_apply(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.statement_apply(jsonb, jsonb) TO authenticated;
