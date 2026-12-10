-- Statement matching that does not confuse similar movements (owner, 2026-12-10).
--
-- statement_preview's Pass 2 gave each line, in statement order, the nearest unclaimed movement of
-- the same amount within +-2 days, reading no description. Reproduced on local: a pharmacy 500
-- (statement Nov 10, YBank Nov 8) took the supermarket's 500 (YBank Nov 11), and the supermarket's
-- line (Nov 12) came out "missing": accepting it would duplicate 500. Now all lines are matched at
-- once (fewest candidates first) and words in common decide between candidates of the same amount
-- (statement_words: the movement's description and match_key against the statement's text), then
-- the date. An undecidable tie between movements that read differently is reported on the line
-- (alternatives). The required conditions (direction, exact amount, +-2 days) are unchanged.
-- statement_preview starts from its live definition; only Pass 2 changes.

-- The words of a bank or movement text that tell it apart: merchant_key (lower case, no accents,
-- no punctuation, no tokens with digits), without short words and the generic ones every bank
-- line carries ("compra", "pago", "transf", "via").
CREATE OR REPLACE FUNCTION public.statement_words(p_text text)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT coalesce(array_agg(DISTINCT w ORDER BY w), '{}')
  FROM unnest(string_to_array(coalesce(public.merchant_key(p_text), ''), ' ')) AS w
  WHERE length(w) >= 3
    AND w <> ALL (ARRAY['del', 'las', 'los', 'con', 'por', 'para', 'via', 'pago', 'pagos', 'compra', 'compras',
                        'transf', 'transferencia', 'deb', 'debito', 'cred', 'credito', 'cargo', 'aut', 'cod',
                        'cash', 'retiro', 'deposito', 'dop', 'usd', 'www', 'com', 'net', 'trx', 'ref'])
$function$;
REVOKE ALL ON FUNCTION public.statement_words(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.statement_words(text) TO authenticated, service_role;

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
  -- Matching by words: every candidate pair (line position, movement) with its likeness.
  v_cands jsonb;
  v_pos integer;
  v_best jsonb;
  v_alts jsonb;
  v_lrow jsonb;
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
      -- An ARCHIVED account of the person answers to the statement's digits (own or alias, same
      -- currency): the screen offers to reactivate it instead of creating a duplicate. Only by
      -- digits, never by bank alone, and only when exactly one account matches. On a dual card the
      -- account to reactivate is its primary side (reactivating it brings the dollar side back).
      'archivedMatch', (
        SELECT CASE WHEN count(*) = 1 THEN min(t.j::text)::jsonb END
        FROM (
          SELECT DISTINCT jsonb_build_object(
            'id', p.id, 'name', p.name, 'type', p.type::text, 'currency', p.currency::text, 'last4', p.last_4_digits) AS j
          FROM public.accounts a
          JOIN public.accounts p ON p.id = coalesce(a.linked_card_id, a.id) AND p.user_id = v_user
          WHERE a.user_id = v_user AND NOT a.is_active AND NOT p.is_active
            AND a.currency::text = v_currency
            AND coalesce(v_last4 ~ '^\d{4}$', false)
            AND (a.last_4_digits = v_last4
                 OR EXISTS (SELECT 1 FROM public.account_digit_aliases d WHERE d.account_id = a.id AND d.last4 = v_last4))
        ) t
      ),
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

  -- Pass 2: 1-to-1 match by direction, exact amount and date within +-2 days (posting lag), for
  -- all lines at once (20261210100000). Taking each line's nearest movement in statement order let
  -- a line take another one's only match: a pharmacy 500 took the supermarket's 500 and the
  -- supermarket's line came out "missing", a duplicate if accepted. Now the line with the fewest
  -- candidates left goes first, and among its candidates the one sharing the most words with the
  -- statement's text wins (the movement's description and the bank text it came from, match_key),
  -- then the nearest date. When another candidate is just as good and reads differently, the line
  -- says so (alternatives): which of them it is cannot be told, and it changes no balance.
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'pos', c.pos, 'tx', c.tx, 'words', c.words, 'dist', c.dist, 'created', c.created, 'txkey', c.txkey)), '[]'::jsonb)
  INTO v_cands
  FROM (
    SELECT ln.pos, t.id AS tx, abs(t.date - ln.line_date) AS dist, t.created_at AS created,
      cardinality(ARRAY(
        SELECT unnest(public.statement_words(ln.description))
        INTERSECT
        SELECT unnest(public.statement_words(coalesce(t.match_key, '') || ' ' || coalesce(t.description, ''))))) AS words,
      array_to_string(public.statement_words(coalesce(t.description, '')), ' ') AS txkey
    FROM (
      SELECT x.ord::integer AS pos, (x.l->>'date')::date AS line_date, round((x.l->>'amount')::numeric, 2) AS line_amount,
        trim(x.l->>'direction') AS direction, coalesce(x.l->>'description', '') AS description
      FROM jsonb_array_elements(v_lines) WITH ORDINALITY AS x(l, ord)
    ) ln
    JOIN public.transactions t ON t.user_id = v_user
      AND NOT t.is_balance_adjustment
      AND NOT (t.id = ANY(v_claimed))
      AND t.date BETWEEN ln.line_date - 2 AND ln.line_date + 2
      AND (
        (ln.direction = 'debit' AND t.account_id = v_account AND (
          (t.type = 'expense' AND round(t.amount, 2) = ln.line_amount)
          OR (t.type IN ('transfer', 'payment') AND (
            round(t.amount, 2) = ln.line_amount
            OR (t.exchange_rate IS NULL AND round(coalesce(t.target_amount, t.amount), 2) = ln.line_amount)
          ))
        ))
        OR
        (ln.direction = 'credit' AND (
          (t.account_id = v_account AND t.type = 'income' AND round(t.amount, 2) = ln.line_amount)
          OR (t.transfer_to_account_id = v_account AND t.type IN ('transfer', 'payment')
              AND round(coalesce(t.target_amount, t.amount), 2) = ln.line_amount)
        ))
      )
    WHERE v_results[ln.pos] IS NULL
  ) c;

  LOOP
    -- The line with the fewest free candidates (then the one that fits best, then statement order).
    SELECT (c->>'pos')::integer INTO v_pos
    FROM jsonb_array_elements(v_cands) c
    WHERE v_results[(c->>'pos')::integer] IS NULL AND NOT ((c->>'tx')::uuid = ANY(v_claimed))
    GROUP BY (c->>'pos')::integer
    ORDER BY count(*), max((c->>'words')::integer) DESC, (c->>'pos')::integer
    LIMIT 1;
    EXIT WHEN v_pos IS NULL;

    SELECT c INTO v_best
    FROM jsonb_array_elements(v_cands) c
    WHERE (c->>'pos')::integer = v_pos AND NOT ((c->>'tx')::uuid = ANY(v_claimed))
    ORDER BY (c->>'words')::integer DESC, (c->>'dist')::integer, (c->>'created')::timestamptz, c->>'tx'
    LIMIT 1;

    SELECT jsonb_agg(c->>'tx' ORDER BY c->>'tx') INTO v_alts
    FROM jsonb_array_elements(v_cands) c
    WHERE (c->>'pos')::integer = v_pos AND NOT ((c->>'tx')::uuid = ANY(v_claimed))
      AND c->>'tx' <> v_best->>'tx'
      AND (c->>'words')::integer = (v_best->>'words')::integer
      AND (c->>'dist')::integer = (v_best->>'dist')::integer
      AND c->>'txkey' <> v_best->>'txkey';

    v_match := (v_best->>'tx')::uuid;
    v_lrow := v_lines->(v_pos - 1);
    v_client_id := public.statement_line_client_id(
      v_user, v_account, (v_lrow->>'date')::date, trim(v_lrow->>'direction'), round((v_lrow->>'amount')::numeric, 2),
      nullif(trim(v_lrow->>'reference'), ''), coalesce(nullif(v_lrow->>'index', '')::integer, v_pos - 1)
    );
    v_claimed := array_append(v_claimed, v_match);
    v_matched_count := v_matched_count + 1;
    v_results[v_pos] := jsonb_build_object(
      'index', coalesce(nullif(v_lrow->>'index', '')::integer, v_pos - 1),
      'date', (v_lrow->>'date')::date,
      'amount', to_char(round((v_lrow->>'amount')::numeric, 2), 'FM999999999990.00'),
      'direction', trim(v_lrow->>'direction'),
      'description', coalesce(v_lrow->>'description', ''),
      'reference', nullif(trim(v_lrow->>'reference'), ''),
      'status', 'matched',
      'matchedTransactionId', v_match,
      'clientId', v_client_id
    ) || CASE WHEN v_alts IS NOT NULL THEN jsonb_build_object('alternatives', v_alts) ELSE '{}'::jsonb END;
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
