-- Phase A of statement and spreadsheet import (docs/propuestas/importar-estados-de-cuenta.md §4, §8):
--   * Widens origin/source checks to support 'statement'.
--   * Adds statement_imports (RLS select-only; writes go through statement_apply).
--   * Adds statement_preview(jsonb) (read-only 1-to-1 matching + DGII tax awareness + balance check).
--   * Adds statement_apply(jsonb, jsonb) (atomic transaction using save_transaction + deterministic client_id).
--
-- Metadata-only constraint updates: no rows in transactions are modified.

ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS transactions_origin_check;
ALTER TABLE public.transactions ADD CONSTRAINT transactions_origin_check
  CHECK (origin = ANY (ARRAY['manual'::text, 'email_auto'::text, 'email_reviewed'::text, 'adjustment'::text, 'statement'::text]));

ALTER TABLE public.card_statements DROP CONSTRAINT IF EXISTS card_statements_source_check;
ALTER TABLE public.card_statements ADD CONSTRAINT card_statements_source_check
  CHECK (source = ANY (ARRAY['manual'::text, 'bank_email'::text, 'statement'::text]));

ALTER TABLE public.account_digit_aliases DROP CONSTRAINT IF EXISTS account_digit_aliases_source_check;
ALTER TABLE public.account_digit_aliases ADD CONSTRAINT account_digit_aliases_source_check
  CHECK (source = ANY (ARRAY['learned'::text, 'manual'::text, 'statement'::text]));

CREATE TABLE IF NOT EXISTS public.statement_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  bank_code text,
  source_format text NOT NULL CHECK (source_format = ANY (ARRAY['pdf'::text, 'xlsx'::text, 'xls'::text, 'csv'::text])),
  period_start date NOT NULL,
  period_end date NOT NULL,
  opening_balance numeric,
  closing_balance numeric,
  currency text NOT NULL CHECK (currency = ANY (ARRAY['DOP'::text, 'USD'::text])),
  status text NOT NULL DEFAULT 'applied' CHECK (status = ANY (ARRAY['pending_review'::text, 'applied'::text, 'dismissed'::text])),
  lines_added integer NOT NULL DEFAULT 0 CHECK (lines_added >= 0),
  lines_matched integer NOT NULL DEFAULT 0 CHECK (lines_matched >= 0),
  source_email_id uuid REFERENCES public.inbound_emails(id) ON DELETE SET NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  applied_at timestamp with time zone,
  CONSTRAINT statement_imports_period_check CHECK (period_end >= period_start)
);

CREATE INDEX IF NOT EXISTS idx_statement_imports_user_account_period
  ON public.statement_imports (user_id, account_id, period_start, period_end);

ALTER TABLE public.statement_imports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS statement_imports_select_own ON public.statement_imports;
CREATE POLICY statement_imports_select_own
  ON public.statement_imports
  FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

REVOKE INSERT, UPDATE, DELETE ON public.statement_imports FROM PUBLIC, anon, authenticated;

-- Deterministic client_id for a statement line so re-importing the same statement never duplicates.
CREATE OR REPLACE FUNCTION public.statement_line_client_id(
  p_user uuid,
  p_account uuid,
  p_date date,
  p_direction text,
  p_amount numeric,
  p_reference text,
  p_index integer
)
RETURNS uuid
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  SELECT md5(
    'ybank:statement:' || p_user::text || ':' || p_account::text || ':' || p_date::text || ':'
    || p_direction || ':' || round(p_amount, 2)::text || ':'
    || coalesce(nullif(trim(p_reference), ''), '') || ':' || p_index::text
  )::uuid
$function$;

REVOKE ALL ON FUNCTION public.statement_line_client_id(uuid, uuid, date, text, numeric, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.statement_line_client_id(uuid, uuid, date, text, numeric, text, integer) TO authenticated;

-- Shared account resolution for statement_preview and statement_apply (RLS-respecting).
CREATE OR REPLACE FUNCTION public.statement_resolve_account(
  p_req_account uuid,
  p_last4 text,
  p_bank_id text,
  p_currency text
)
RETURNS TABLE(id uuid, name text, type text, currency text, last_4_digits text)
LANGUAGE plpgsql
STABLE
SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_account uuid;
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;

  IF p_req_account IS NOT NULL THEN
    RETURN QUERY
    SELECT a.id, a.name, a.type::text, a.currency::text, a.last_4_digits
    FROM public.accounts a
    WHERE a.id = p_req_account AND a.user_id = v_user AND a.is_active;

    IF NOT FOUND THEN
      PERFORM public.app_error('ybank.account_not_found', 'Cuenta no encontrada', '{}'::jsonb, 'no_data_found');
    END IF;
    RETURN;
  END IF;

  IF p_last4 ~ '^\d{4}$' THEN
    SELECT CASE WHEN count(*) = 1 THEN min(a.id::text)::uuid END INTO v_account
    FROM public.accounts a
    WHERE a.user_id = v_user AND a.is_active AND a.currency::text = p_currency
      AND (a.last_4_digits = p_last4
           OR EXISTS (SELECT 1 FROM public.account_digit_aliases d WHERE d.account_id = a.id AND d.last4 = p_last4));
  END IF;

  IF v_account IS NULL AND p_bank_id IS NOT NULL THEN
    SELECT CASE WHEN count(*) = 1 THEN min(a.id::text)::uuid END INTO v_account
    FROM public.accounts a
    JOIN public.institutions i ON i.id = a.institution_id
    WHERE a.user_id = v_user AND a.is_active AND a.type IN ('checking', 'savings')
      AND a.currency::text = p_currency AND i.bank_code = p_bank_id;
  END IF;

  IF v_account IS NOT NULL THEN
    RETURN QUERY
    SELECT a.id, a.name, a.type::text, a.currency::text, a.last_4_digits
    FROM public.accounts a
    WHERE a.id = v_account AND a.user_id = v_user AND a.is_active;
  END IF;
END $function$;

REVOKE ALL ON FUNCTION public.statement_resolve_account(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.statement_resolve_account(uuid, text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.statement_preview(p_statement jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_currency text := nullif(trim(p_statement->>'currency'), '');
  v_period_start date := nullif(p_statement->>'periodStart', '')::date;
  v_period_end date := nullif(p_statement->>'periodEnd', '')::date;
  v_closing numeric := nullif(p_statement->>'closingBalance', '')::numeric;
  v_bank_id text := nullif(trim(p_statement->>'bankId'), '');
  v_last4 text := nullif(trim(p_statement->>'last4'), '');
  v_req_account uuid := nullif(p_statement->>'accountId', '')::uuid;
  v_lines jsonb := p_statement->'lines';
  v_account uuid;
  v_acc record;
  v_idx_list integer[] := ARRAY[]::integer[];
  v_line record;
  v_claimed uuid[] := ARRAY[]::uuid[];
  v_claimed_tax uuid[] := ARRAY[]::uuid[];
  v_results jsonb[] := ARRAY[]::jsonb[];
  v_match uuid;
  v_client_id uuid;
  v_status text;
  v_matched_count integer := 0;
  v_matched_tax_count integer := 0;
  v_missing_count integer := 0;
  v_missing_net numeric := 0;
  v_extra jsonb := '[]'::jsonb;
  v_extra_count integer := 0;
  v_ybank_raw numeric;
  v_ybank numeric;
  v_diff numeric;
  v_proj_diff numeric;
  v_already boolean := false;
  v_balance jsonb := NULL;
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;

  IF v_currency IS NULL OR v_currency NOT IN ('DOP', 'USD')
     OR v_period_start IS NULL OR v_period_end IS NULL OR v_period_end < v_period_start
     OR v_lines IS NULL OR jsonb_typeof(v_lines) <> 'array' THEN
    PERFORM public.app_error('ybank.statement_invalid', 'Los datos del estado de cuenta no son válidos', '{}'::jsonb, 'check_violation');
  END IF;

  -- Validate every line up front so errors surface consistently whether or not an account matches.
  FOR v_line IN
    SELECT
      coalesce(nullif(x.l->>'index', '')::integer, x.ord::integer - 1) AS idx,
      nullif(x.l->>'date', '')::date AS line_date,
      nullif(x.l->>'amount', '')::numeric AS line_amount,
      nullif(trim(x.l->>'direction'), '') AS direction,
      coalesce(x.l->>'description', '') AS description,
      nullif(trim(x.l->>'reference'), '') AS reference
    FROM jsonb_array_elements(v_lines) WITH ORDINALITY AS x(l, ord)
  LOOP
    IF v_line.idx < 0 OR v_line.idx = ANY(v_idx_list)
       OR v_line.line_date IS NULL
       OR v_line.line_amount IS NULL OR v_line.line_amount <= 0
       OR v_line.direction IS NULL OR v_line.direction NOT IN ('debit', 'credit') THEN
      PERFORM public.app_error('ybank.statement_invalid', 'Una línea del estado de cuenta no tiene fecha, tipo o monto válido', '{}'::jsonb, 'check_violation');
    END IF;
    v_idx_list := array_append(v_idx_list, v_line.idx);
  END LOOP;

  SELECT r.id, r.name, r.type, r.currency, r.last_4_digits INTO v_acc
  FROM public.statement_resolve_account(v_req_account, v_last4, v_bank_id, v_currency) r;

  IF v_acc.id IS NOT NULL AND v_acc.currency <> v_currency THEN
    PERFORM public.app_error(
      'ybank.statement_currency_mismatch',
      format('El estado está en %s pero la cuenta seleccionada está en %s', v_currency, v_acc.currency),
      jsonb_build_object('statementCurrency', v_currency, 'accountCurrency', v_acc.currency),
      'check_violation'
    );
  END IF;
  v_account := v_acc.id;

  IF v_account IS NULL THEN
    SELECT coalesce(jsonb_agg(
      jsonb_build_object(
        'index', coalesce(nullif(x.l->>'index', '')::integer, x.ord::integer - 1),
        'date', (x.l->>'date')::date,
        'amount', to_char(round((x.l->>'amount')::numeric, 2), 'FM999999999990.00'),
        'direction', x.l->>'direction',
        'description', coalesce(x.l->>'description', ''),
        'reference', nullif(trim(x.l->>'reference'), ''),
        'status', 'missing',
        'matchedTransactionId', NULL,
        'clientId', NULL
      ) ORDER BY coalesce(nullif(x.l->>'index', '')::integer, x.ord::integer - 1)
    ), '[]'::jsonb)
    INTO v_extra
    FROM jsonb_array_elements(v_lines) WITH ORDINALITY AS x(l, ord);

    v_missing_count := jsonb_array_length(v_lines);
    RETURN jsonb_build_object(
      'account', NULL,
      'accountStatus', 'not_found',
      'alreadyImported', false,
      'balance', NULL,
      'lines', v_extra,
      'extraInYbank', '[]'::jsonb,
      'summary', jsonb_build_object(
        'totalLines', v_missing_count,
        'matchedCount', 0,
        'matchedTaxCount', 0,
        'missingCount', v_missing_count,
        'extraCount', 0
      )
    );
  END IF;

  -- Initialize result slots in input order; size equals array length.
  SELECT array_agg(NULL::jsonb ORDER BY x.ord) INTO v_results
  FROM jsonb_array_elements(v_lines) WITH ORDINALITY AS x(l, ord);

  -- Pass 1: exact client_id match first so previously imported lines always claim their own row
  -- even when the statement has duplicate amounts on the same day.
  FOR v_line IN
    SELECT
      x.ord::integer AS pos,
      coalesce(nullif(x.l->>'index', '')::integer, x.ord::integer - 1) AS idx,
      (x.l->>'date')::date AS line_date,
      round((x.l->>'amount')::numeric, 2) AS line_amount,
      trim(x.l->>'direction') AS direction,
      coalesce(x.l->>'description', '') AS description,
      nullif(trim(x.l->>'reference'), '') AS reference
    FROM jsonb_array_elements(v_lines) WITH ORDINALITY AS x(l, ord)
  LOOP
    v_client_id := public.statement_line_client_id(
      v_user, v_account, v_line.line_date, v_line.direction, v_line.line_amount, v_line.reference, v_line.idx
    );
    SELECT t.id INTO v_match
    FROM public.transactions t
    WHERE t.id = v_client_id AND t.user_id = v_user;

    IF v_match IS NOT NULL THEN
      v_claimed := array_append(v_claimed, v_match);
      v_matched_count := v_matched_count + 1;
      v_results[v_line.pos] := jsonb_build_object(
        'index', v_line.idx,
        'date', v_line.line_date,
        'amount', to_char(v_line.line_amount, 'FM999999999990.00'),
        'direction', v_line.direction,
        'description', v_line.description,
        'reference', v_line.reference,
        'status', 'matched',
        'matchedTransactionId', v_match,
        'clientId', v_client_id
      );
    END IF;
  END LOOP;

  -- Pass 2: 1-to-1 match by direction, exact amount, and date within +-2 days (posting lag).
  FOR v_line IN
    SELECT
      x.ord::integer AS pos,
      coalesce(nullif(x.l->>'index', '')::integer, x.ord::integer - 1) AS idx,
      (x.l->>'date')::date AS line_date,
      round((x.l->>'amount')::numeric, 2) AS line_amount,
      trim(x.l->>'direction') AS direction,
      coalesce(x.l->>'description', '') AS description,
      nullif(trim(x.l->>'reference'), '') AS reference
    FROM jsonb_array_elements(v_lines) WITH ORDINALITY AS x(l, ord)
    ORDER BY x.ord
  LOOP
    IF v_results[v_line.pos] IS NOT NULL THEN
      CONTINUE;
    END IF;

    v_match := NULL;
    SELECT t.id INTO v_match
    FROM public.transactions t
    WHERE t.user_id = v_user
      AND NOT t.is_balance_adjustment
      AND NOT (t.id = ANY(v_claimed))
      AND t.date BETWEEN v_line.line_date - 2 AND v_line.line_date + 2
      AND (
        (v_line.direction = 'debit' AND t.account_id = v_account AND (
          (t.type = 'expense' AND round(t.amount, 2) = v_line.line_amount)
          OR (t.type IN ('transfer', 'payment') AND (
            round(t.amount, 2) = v_line.line_amount
            OR (t.exchange_rate IS NULL AND round(coalesce(t.target_amount, t.amount), 2) = v_line.line_amount)
          ))
        ))
        OR
        (v_line.direction = 'credit' AND (
          (t.account_id = v_account AND t.type = 'income' AND round(t.amount, 2) = v_line.line_amount)
          OR (t.transfer_to_account_id = v_account AND t.type IN ('transfer', 'payment')
              AND round(coalesce(t.target_amount, t.amount), 2) = v_line.line_amount)
        ))
      )
    ORDER BY abs(t.date - v_line.line_date), t.created_at, t.id
    LIMIT 1;

    v_client_id := public.statement_line_client_id(
      v_user, v_account, v_line.line_date, v_line.direction, v_line.line_amount, v_line.reference, v_line.idx
    );

    IF v_match IS NOT NULL THEN
      v_claimed := array_append(v_claimed, v_match);
      v_matched_count := v_matched_count + 1;
      v_results[v_line.pos] := jsonb_build_object(
        'index', v_line.idx,
        'date', v_line.line_date,
        'amount', to_char(v_line.line_amount, 'FM999999999990.00'),
        'direction', v_line.direction,
        'description', v_line.description,
        'reference', v_line.reference,
        'status', 'matched',
        'matchedTransactionId', v_match,
        'clientId', v_client_id
      );
    END IF;
  END LOOP;

  -- Pass 3: separate DGII tax lines on the statement (YBank stores tax inside the transfer row).
  FOR v_line IN
    SELECT
      x.ord::integer AS pos,
      coalesce(nullif(x.l->>'index', '')::integer, x.ord::integer - 1) AS idx,
      (x.l->>'date')::date AS line_date,
      round((x.l->>'amount')::numeric, 2) AS line_amount,
      trim(x.l->>'direction') AS direction,
      coalesce(x.l->>'description', '') AS description,
      nullif(trim(x.l->>'reference'), '') AS reference
    FROM jsonb_array_elements(v_lines) WITH ORDINALITY AS x(l, ord)
    ORDER BY x.ord
  LOOP
    IF v_results[v_line.pos] IS NOT NULL THEN
      CONTINUE;
    END IF;

    v_client_id := public.statement_line_client_id(
      v_user, v_account, v_line.line_date, v_line.direction, v_line.line_amount, v_line.reference, v_line.idx
    );
    v_match := NULL;

    IF v_line.direction = 'debit' THEN
      SELECT t.id INTO v_match
      FROM public.transactions t
      WHERE t.user_id = v_user
        AND NOT t.is_balance_adjustment
        AND t.account_id = v_account
        AND t.type IN ('transfer', 'payment')
        AND t.transfer_kind IS NOT NULL
        AND t.exchange_rate IS NULL
        AND t.amount > coalesce(t.target_amount, t.amount)
        AND round(t.amount - coalesce(t.target_amount, t.amount), 2) = v_line.line_amount
        AND t.date BETWEEN v_line.line_date - 2 AND v_line.line_date + 2
        AND NOT (t.id = ANY(v_claimed_tax))
      ORDER BY abs(t.date - v_line.line_date), t.created_at, t.id
      LIMIT 1;
    END IF;

    IF v_match IS NOT NULL THEN
      v_claimed_tax := array_append(v_claimed_tax, v_match);
      v_status := 'matched_tax';
      v_matched_tax_count := v_matched_tax_count + 1;
    ELSE
      v_status := 'missing';
      v_missing_count := v_missing_count + 1;
      v_missing_net := v_missing_net + CASE
        WHEN v_acc.type = 'credit_card' THEN
          CASE WHEN v_line.direction = 'debit' THEN v_line.line_amount ELSE -v_line.line_amount END
        ELSE
          CASE WHEN v_line.direction = 'credit' THEN v_line.line_amount ELSE -v_line.line_amount END
      END;
    END IF;

    v_results[v_line.pos] := jsonb_build_object(
      'index', v_line.idx,
      'date', v_line.line_date,
      'amount', to_char(v_line.line_amount, 'FM999999999990.00'),
      'direction', v_line.direction,
      'description', v_line.description,
      'reference', v_line.reference,
      'status', v_status,
      'matchedTransactionId', v_match,
      'clientId', v_client_id
    );
  END LOOP;

  -- Movements in YBank during the statement period that do not appear on the statement.
  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id', t.id,
      'date', t.date,
      'type', t.type,
      'amount', CASE
        WHEN t.transfer_to_account_id = v_account AND t.type IN ('transfer', 'payment')
          THEN round(coalesce(t.target_amount, t.amount), 2)
        ELSE round(t.amount, 2)
      END,
      'direction', CASE
        WHEN t.account_id = v_account AND t.type = 'income' THEN 'credit'
        WHEN t.transfer_to_account_id = v_account AND t.type IN ('transfer', 'payment') THEN 'credit'
        ELSE 'debit'
      END,
      'description', t.description
    ) ORDER BY t.date, t.created_at, t.id
  ), '[]'::jsonb),
  count(*)::integer
  INTO v_extra, v_extra_count
  FROM public.transactions t
  WHERE t.user_id = v_user
    AND NOT t.is_balance_adjustment
    AND t.date BETWEEN v_period_start AND v_period_end
    AND (t.account_id = v_account OR (t.transfer_to_account_id = v_account AND t.type IN ('transfer', 'payment')))
    AND NOT (t.id = ANY(v_claimed));

  IF v_closing IS NOT NULL THEN
    v_ybank_raw := round(public.account_balance_at(v_account, v_period_end), 2);
    v_ybank := CASE WHEN v_acc.type = 'credit_card' THEN -v_ybank_raw ELSE v_ybank_raw END;
    v_diff := round(v_closing - v_ybank, 2);
    v_proj_diff := round(v_closing - (v_ybank + v_missing_net), 2);
    v_balance := jsonb_build_object(
      'closingBalance', round(v_closing, 2),
      'ybankBalanceAtEnd', v_ybank,
      'difference', v_diff,
      'projectedDifference', v_proj_diff,
      'reconciles', (v_diff = 0),
      'reconcilesAfterMissing', (v_proj_diff = 0)
    );
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.statement_imports s
    WHERE s.user_id = v_user
      AND s.account_id = v_account
      AND s.period_start = v_period_start
      AND s.period_end = v_period_end
      AND s.status = 'applied'
  ) INTO v_already;

  RETURN jsonb_build_object(
    'account', jsonb_build_object(
      'id', v_acc.id,
      'name', v_acc.name,
      'type', v_acc.type,
      'currency', v_acc.currency,
      'last4', v_acc.last_4_digits
    ),
    'accountStatus', 'matched',
    'alreadyImported', v_already,
    'balance', v_balance,
    'lines', coalesce(to_jsonb(v_results), '[]'::jsonb),
    'extraInYbank', v_extra,
    'summary', jsonb_build_object(
      'totalLines', coalesce(array_length(v_results, 1), 0),
      'matchedCount', v_matched_count,
      'matchedTaxCount', v_matched_tax_count,
      'missingCount', v_missing_count,
      'extraCount', v_extra_count
    )
  );
END $function$;

REVOKE ALL ON FUNCTION public.statement_preview(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.statement_preview(jsonb) TO authenticated;

-- SECURITY DEFINER so statement_imports remains locked against direct client writes; checks auth.uid(),
-- account ownership, and category usability explicitly.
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
    PERFORM public.record_card_statement(jsonb_build_object(
      'card_id', v_account,
      'cutoff_date', nullif(v_card_stmt->>'cutoffDate', ''),
      'statement_balance_primary', nullif(v_card_stmt->>'statementBalancePrimary', ''),
      'statement_balance_secondary', nullif(v_card_stmt->>'statementBalanceSecondary', ''),
      'minimum_payment_primary', nullif(v_card_stmt->>'minimumPaymentPrimary', ''),
      'minimum_payment_secondary', nullif(v_card_stmt->>'minimumPaymentSecondary', ''),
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
