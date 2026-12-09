-- Statement imports, phase D: create the account from its statement
-- (docs/propuestas/importar-estados-de-cuenta.md §4.3 and §7, owner-approved; decisions of
-- 2026-12-08: ask today's balance, compute APAP's opening balance, dual cards later).
--
-- A statement of an account YBank does not have: the preview proposes the new account (newAccount:
-- name, type, bank, digits, currency, opening balance, limit and cut-off day of a card), and
-- statement_apply with decisions.createAccount creates it with initial_balance = the statement's
-- opening balance as of the period's first day (accounts.history_from), takes every line as its
-- history, and refuses everything unless the result is exactly the statement's closing balance.
-- decisions.currentBalance (what the bank shows today; on a card, the debt) becomes today's
-- balance adjustment. With no opening balance printed (APAP) it is computed from the closing
-- balance and the lines. Dual-currency cards are refused for now.
--
-- account_balance_anchor() honours history_from: an account whose history starts on the
-- statement's first day does not see that statement as already inside its balance.

ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS history_from date;
COMMENT ON COLUMN public.accounts.history_from IS
  'The first day of the account''s history in YBank when it was created from a statement: initial_balance is the balance just before it.';

CREATE OR REPLACE FUNCTION public.account_balance_anchor(p_account_id uuid)
 RETURNS date
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT greatest(
           coalesce(a.history_from - 1, (a.created_at AT TIME ZONE 'America/Santo_Domingo')::date),
           (SELECT max(t.date) FROM public.transactions t WHERE t.account_id = a.id AND t.is_balance_adjustment))
  FROM public.accounts a WHERE a.id = p_account_id
$function$;

-- The balance before the statement's first line: printed, or computed from the closing balance and
-- the lines (APAP prints none). A card's balance is its debt.
CREATE OR REPLACE FUNCTION public.statement_opening_balance(p_statement jsonb)
 RETURNS numeric
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT coalesce(
    nullif(p_statement->>'openingBalance', '')::numeric,
    nullif(p_statement->>'closingBalance', '')::numeric
      - coalesce((SELECT sum(CASE
            WHEN (p_statement->>'product') = 'credit_card'
              THEN CASE WHEN l->>'direction' = 'debit' THEN (l->>'amount')::numeric ELSE -(l->>'amount')::numeric END
            ELSE CASE WHEN l->>'direction' = 'credit' THEN (l->>'amount')::numeric ELSE -(l->>'amount')::numeric END
          END) FROM jsonb_array_elements(coalesce(p_statement->'lines', '[]'::jsonb)) l), 0))
$function$;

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
                 AND nullif(p_statement->'cardStatement'->>'statementBalanceSecondary', '') IS NULL)
  FROM (SELECT 1) one
  LEFT JOIN public.institutions i ON i.bank_code = p_statement->>'bankId'
$function$;
REVOKE ALL ON FUNCTION public.statement_new_account_proposal(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.statement_new_account_proposal(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.statement_create_account_from(p_user uuid, p_statement jsonb, p_new jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_prop jsonb := public.statement_new_account_proposal(p_statement);
  v_type text := coalesce(nullif(p_new->>'type', ''), v_prop->>'type');
  v_open numeric := (v_prop->>'openingBalance')::numeric;
  v_limit numeric := coalesce(nullif(p_new->>'creditLimit', '')::numeric, nullif(v_prop->>'creditLimit', '')::numeric);
  v_id uuid;
BEGIN
  IF (v_prop->>'isDualCard')::boolean THEN
    PERFORM public.app_error('ybank.statement_dual_card_not_yet', 'Todavía no creamos tarjetas de dos monedas desde un estado: créala y luego importa el estado',
      '{}'::jsonb, 'check_violation');
  END IF;
  IF v_type NOT IN ('savings', 'checking', 'credit_card') THEN
    PERFORM public.app_error('ybank.statement_new_account_type', 'Desde un estado se crean cuentas de ahorro, corrientes o tarjetas',
      '{}'::jsonb, 'check_violation');
  END IF;
  IF NOT (v_prop->>'canCreate')::boolean THEN
    PERFORM public.app_error('ybank.statement_opening_unknown', 'Este estado no dice su saldo: no se puede crear la cuenta desde él',
      '{}'::jsonb, 'check_violation');
  END IF;
  IF v_type = 'credit_card' AND (v_limit IS NULL OR v_limit <= 0) THEN
    PERFORM public.app_error('ybank.credit_limit_required', 'El límite de crédito es obligatorio para tarjetas de crédito', '{}'::jsonb, 'check_violation');
  END IF;

  INSERT INTO public.accounts
    (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance,
     last_4_digits, cutoff_day, history_from, is_active)
  VALUES
    (p_user, (v_prop->>'institutionId')::uuid,
     coalesce(nullif(btrim(p_new->>'name'), ''), v_prop->>'name'),
     v_type::public.account_type, (p_statement->>'currency')::public.currency_code,
     CASE WHEN v_type = 'credit_card' THEN v_limit END,
     CASE WHEN v_type = 'credit_card' THEN -v_open ELSE v_open END,
     CASE WHEN v_type = 'credit_card' THEN -v_open ELSE v_open END,
     nullif(v_prop->>'last4', ''),
     CASE WHEN v_type = 'credit_card' THEN (v_prop->>'cutoffDay')::int END,
     (p_statement->>'periodStart')::date, true)
  RETURNING id INTO v_id;
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public.statement_create_account_from(uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated;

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
  v_anchor date;
  v_covered_count integer := 0;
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
      -- What a new account from this statement would be (phase D): the screen offers to create it.
      'newAccount', public.statement_new_account_proposal(p_statement),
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

  -- The day up to which the account's balance already holds everything: when it was created (its
  -- opening balance) or its latest balance adjustment. A statement line up to then that YBank never
  -- recorded is inside that balance, not missing: adding it would count it twice (staging,
  -- 2026-12-08: a November statement on an account created on 30 November took it to -18,301.15).
  v_anchor := public.account_balance_anchor(v_account);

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
    ELSIF v_line.line_date <= v_anchor THEN
      v_status := 'covered';
      v_covered_count := v_covered_count + 1;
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
    'coveredUntil', v_anchor,
    'alreadyImported', v_already,
    'balance', v_balance,
    -- Missing lines carry what a transfer between own accounts would need: the other side already
    -- in YBank (joinCandidates, suggestedJoinId when there is exactly one and no other line wants
    -- it), whether the text looks like a transfer, and the account the person usually sends to.
    'lines', coalesce((
      WITH l AS (
        SELECT u.r, u.ord,
               CASE WHEN u.r->>'status' = 'missing' THEN public.statement_line_transfer_info(v_user, v_account, u.r) END AS info
        FROM unnest(v_results) WITH ORDINALITY AS u(r, ord)
      ), shared AS (
        SELECT l.info->>'suggestedJoinId' AS id FROM l
        WHERE l.info->>'suggestedJoinId' IS NOT NULL GROUP BY 1 HAVING count(*) > 1
      )
      , m AS (
        SELECT (l.r->>'index')::int AS idx, (l.r->>'date')::date AS d, round((l.r->>'amount')::numeric, 2) AS amt,
               l.r->>'direction' AS dir, lower(coalesce(l.r->>'description', '')) AS txt
        FROM l WHERE l.r->>'status' = 'missing'
      ), pairs AS (
        -- A payment out and, the same day or the next, the DGII tax on it as its own line.
        SELECT DISTINCT ON (t.idx) p.idx AS principal, t.idx AS tax
        FROM m p JOIN m t ON t.idx <> p.idx
        WHERE p.dir = 'debit' AND t.dir = 'debit' AND abs(t.d - p.d) <= 1 AND t.amt > 0
          AND t.txt ~ '(impuesto|dgii|ley|0[.,]15 ?%|0[.,]2 ?%|retenc)'
          AND t.amt = round(p.amt * coalesce((SELECT r.rate FROM public.transfer_tax_rule(p.d, 'third_party') r), 0), 2)
        ORDER BY t.idx, abs(t.d - p.d), p.idx
      )
      SELECT jsonb_agg(l.r
               || coalesce(CASE WHEN l.info->>'suggestedJoinId' IN (SELECT id FROM shared)
                                THEN l.info || jsonb_build_object('suggestedJoinId', NULL)
                                ELSE l.info END, '{}'::jsonb)
               || jsonb_strip_nulls(jsonb_build_object(
                    'taxLineIndex', (SELECT min(pr.tax) FROM pairs pr WHERE pr.principal = (l.r->>'index')::int),
                    'taxOfIndex', (SELECT min(pr.principal) FROM pairs pr WHERE pr.tax = (l.r->>'index')::int)))
             ORDER BY l.ord)
      FROM l), '[]'::jsonb),
    'extraInYbank', v_extra,
    'summary', jsonb_build_object(
      'totalLines', coalesce(array_length(v_results, 1), 0),
      'matchedCount', v_matched_count,
      'matchedTaxCount', v_matched_tax_count,
      'missingCount', v_missing_count,
      'coveredCount', v_covered_count,
      'extraCount', v_extra_count
    )
  );
END $function$;


REVOKE ALL ON FUNCTION public.statement_preview(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.statement_preview(jsonb) TO authenticated;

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
    -- What the bank shows today (owner's decision): an adjustment dated today, so the account is
    -- up to date and later emails continue from there. On a card it is the debt.
    IF nullif(p_decisions->>'currentBalance', '') IS NOT NULL THEN
      PERFORM public.set_account_balance(v_account,
        CASE WHEN v_acc.type = 'credit_card' THEN -(p_decisions->>'currentBalance')::numeric ELSE (p_decisions->>'currentBalance')::numeric END);
    END IF;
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
    'createdAccountId', CASE WHEN v_created THEN v_account END,
    'accountId', v_account,
    'addedCount', v_added_count,
    'joinedCount', v_joined_count,
    'taxIncludedCount', v_included_count,
    'transactionIds', to_jsonb(v_tx_ids),
    'balanceAfter', v_bal_after
  );
END $function$;


REVOKE ALL ON FUNCTION public.statement_apply(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.statement_apply(jsonb, jsonb) TO authenticated;
