-- A transfer announced by several notices of the same bank is recorded once, even when one of them
-- has no confirmation number (staging, 2026-12-14: BHD sent two notices with the number and a third,
-- "Pagos al Instante en Proceso", without it; the third created a second movement).
--
-- 20261208900000 only joined notices with the same reference. Now ingest_find_notice decides:
--   * same reference: the same movement, as before;
--   * a transfer sent with no reference on exactly one side: the same movement when bank, accounts,
--     amount, day and minute match, unless another number already tells them apart. Two real
--     transfers, equal and in the same minute, stay two.
-- With no number on either side, or without a time, there is no proof and nothing is joined. Other
-- kinds (two equal purchases) are left alone: they may be two real ones.
--
-- A movement the person deleted no longer comes back with another notice of it: that email ends as
-- 'ignored', reason repeat_of_deleted_movement. Before, the repeat recorded it again.
--
-- No data is changed. ingest_record_event is the one of 20261209000000_ingest_missing_account_hints
-- and ingest_bank_transaction the live one, with only those blocks changed.

CREATE FUNCTION public.ingest_find_notice(p_user uuid, p_event jsonb)
 RETURNS TABLE(transaction_id uuid)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  WITH incoming AS (
    SELECT nullif(btrim(p_event->>'reference'), '') AS ref
  ), alike AS (
    -- Recorded emails of the same bank, kind and amount. transaction_id is NULL once the person
    -- deletes the movement (the foreign key clears it).
    SELECT e.id, e.transaction_id, e.received_at, nullif(btrim(e.event->>'reference'), '') AS ref,
           e.event->>'accountLast4' AS source,
           e.event->>'eventType' = 'transfer_out'
             AND e.event->>'occurredOn' = p_event->>'occurredOn'
             AND e.event->>'occurredAt' = p_event->>'occurredAt'
             AND e.event->>'counterpartyLast4' = p_event->>'counterpartyLast4' AS same_moment
    FROM public.inbound_emails e
    WHERE e.user_id = p_user
      AND e.status = 'recorded'
      AND e.bank_id = p_event->>'bankId'
      AND e.event->>'eventType' = p_event->>'eventType'
      AND (e.event->>'amount')::numeric = (p_event->>'amount')::numeric
      AND e.event->>'currency' = p_event->>'currency'
  )
  SELECT a.transaction_id
  FROM alike a CROSS JOIN incoming i
  WHERE a.ref = i.ref
     OR (a.same_moment
         AND (a.ref IS NULL) <> (i.ref IS NULL)
         -- Another number or another source account on any notice of that movement (or, once deleted,
         -- of that minute) means this one is a different transfer. All its notices are looked at
         -- because BHD leaves the source account out of some.
         AND NOT EXISTS (
           SELECT 1 FROM alike o
           WHERE (o.ref <> i.ref OR o.source <> p_event->>'accountLast4')
             AND (o.transaction_id = a.transaction_id OR (a.transaction_id IS NULL AND o.same_moment))))
  -- A movement that still exists goes before a deleted one; the same number before a likeness.
  ORDER BY (a.transaction_id IS NULL), coalesce(a.ref = i.ref, false) DESC, a.received_at, a.id
  LIMIT 1
$function$;

-- Only the ingestion uses it (as its owner).
REVOKE ALL ON FUNCTION public.ingest_find_notice(uuid, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.ingest_record_event(p_user uuid, p_event jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_kind text := p_event->>'eventType';
  v_amount numeric := (p_event->>'amount')::numeric;
  v_currency text := p_event->>'currency';
  v_date date := (p_event->>'occurredOn')::date;
  v_last4 text := p_event->>'accountLast4';
  v_other_last4 text := p_event->>'counterpartyLast4';
  v_account uuid;
  v_other uuid;
  v_other_currency text;
  v_match uuid;
  v_suggest jsonb;
  v_out record;
  v_label text;
  v_tx jsonb;
  v_id uuid;
  v_enrich jsonb;
  v_hint jsonb;
  v_notice record;
BEGIN
  IF v_amount IS NULL OR v_amount <= 0 OR v_currency IS NULL OR v_date IS NULL THEN
    PERFORM public.app_error('ybank.event_incomplete', 'Evento incompleto', '{}'::jsonb, 'check_violation');
  END IF;

  -- Another notice of a movement already recorded: never a second one. If the person deleted that
  -- movement, it does not come back either (NULL: the caller files the email as ignored).
  SELECT * INTO v_notice FROM public.ingest_find_notice(p_user, p_event);
  IF FOUND THEN
    PERFORM set_config('ybank.ingest_paired', CASE WHEN v_notice.transaction_id IS NULL THEN 'deleted' ELSE 'on' END, true);
    RETURN v_notice.transaction_id;
  END IF;

  IF v_last4 IS NOT NULL THEN
    v_account := public.ingest_find_account(p_user, v_last4, v_currency);
    IF v_account IS NULL THEN
      -- What the inbox can offer: reactivate an archived account with those digits, or create one
      -- already filled with the bank, digits and currency of the email (never done on its own).
      v_hint := public.ingest_missing_account_hint(p_user, p_event->>'bankId', v_currency, v_last4);
      PERFORM public.app_error('ybank.account_not_found_by_digits', format('No encontramos una cuenta %s terminada en %s', v_currency, v_last4),
        jsonb_build_object('currency', v_currency, 'last4', v_last4) || v_hint, 'no_data_found');
    END IF;
  ELSE
    -- The email does not name the account: the user's only checking/savings account at that bank.
    v_account := public.ingest_find_bank_account(p_user, p_event->>'bankId', v_currency);
    IF v_account IS NULL THEN
      v_hint := public.ingest_missing_account_hint(p_user, p_event->>'bankId', v_currency, NULL);
      PERFORM public.app_error('ybank.account_missing_in_email', format('El correo no dice la cuenta y no tienes una sola cuenta %s en este banco', v_currency),
        jsonb_build_object('currency', v_currency) || v_hint, 'no_data_found');
    END IF;
  END IF;

  v_label := coalesce(nullif(p_event->>'merchant', ''), nullif(p_event->>'counterpartyName', ''));
  CASE v_kind
    WHEN 'purchase' THEN
      v_tx := jsonb_build_object('type', 'expense', 'account_id', v_account, 'payment_method', 'card',
                                 'description', coalesce(v_label, 'Compra'));
    WHEN 'fee' THEN
      v_tx := jsonb_build_object('type', 'expense', 'account_id', v_account, 'payment_method', 'direct_debit',
                                 'description', coalesce(v_label, 'Cargo bancario'));
    WHEN 'bill_payment' THEN
      v_tx := jsonb_build_object('type', 'expense', 'account_id', v_account, 'payment_method', 'direct_debit',
                                 'description', coalesce(v_label, 'Pago de servicio'));
    WHEN 'transfer_in' THEN
      -- Already recorded as a transfer into this account (from the sending bank's email or by hand)?
      SELECT t.id INTO v_match
      FROM public.transactions t
      WHERE t.user_id = p_user
        AND t.type IN ('transfer', 'payment')
        AND t.transfer_to_account_id = v_account
        AND coalesce(t.target_amount, t.amount) = v_amount
        -- Sent before (or the day) it arrived; a day of slack for dates typed by hand.
        AND t.date BETWEEN v_date - 7 AND v_date + 1
        AND NOT EXISTS (SELECT 1 FROM public.inbound_emails e
                        WHERE e.transaction_id = t.id AND e.event->>'eventType' = 'transfer_in')
      ORDER BY abs(t.date - v_date), t.created_at
      LIMIT 1;
      IF v_match IS NOT NULL THEN
        SELECT t.date, t.account_id, a.name INTO v_out
        FROM public.transactions t JOIN public.accounts a ON a.id = t.account_id
        WHERE t.id = v_match;
        -- A day apart at most: the same money, joined on its own.
        IF v_out.date >= v_date - 1 THEN
          PERFORM set_config('ybank.ingest_paired', 'on', true);
          RETURN v_match;
        END IF;
        -- Two to seven days (ACH, a weekend): it may be that transfer or another one for the same
        -- amount whose own sending email never came. The user decides; nothing is recorded yet.
        PERFORM public.app_error('ybank.own_transfer_to_confirm',
          format('Parece que es tu transferencia del %s desde %s: confírmala', to_char(v_out.date, 'DD/MM/YYYY'), v_out.name),
          jsonb_build_object('transactionId', v_match, 'linked', true,
                             'sourceAccountId', v_out.account_id, 'sourceAccountName', v_out.name,
                             'destinationAccountId', v_account, 'date', v_out.date),
          'check_violation');
      END IF;
      -- A transfer the user sent from another of their accounts, for the same amount, whose
      -- destination the sending bank never said (Scotiabank's "Transferencias a terceros" also
      -- covers the user's own accounts at other banks; ACH arrives hours or days later). Recorded as
      -- a third party, or still waiting in the inbox: never a second movement, the user confirms
      -- it is the same money (doc 06 §5.9).
      SELECT 'transaction' AS kind, t.id, t.account_id AS source_id, t.date INTO v_out
      FROM public.transactions t JOIN public.accounts a ON a.id = t.account_id
      WHERE t.user_id = p_user
        AND t.type = 'transfer'
        AND t.transfer_to_account_id IS NULL
        AND t.account_id <> v_account
        AND a.currency::text = v_currency
        AND coalesce(t.target_amount, t.amount) = v_amount
        AND t.date BETWEEN v_date - 7 AND v_date + 1
        AND NOT EXISTS (SELECT 1 FROM public.inbound_emails e
                        WHERE e.transaction_id = t.id AND e.event->>'eventType' = 'transfer_in')
      ORDER BY abs(t.date - v_date), t.created_at
      LIMIT 1;
      IF v_out.id IS NULL THEN
        SELECT 'email' AS kind, e.id, NULL::uuid AS source_id, (e.event->>'occurredOn')::date AS date INTO v_out
        FROM public.inbound_emails e
        WHERE e.user_id = p_user AND e.status = 'needs_review' AND e.reason_code = 'transfer_destination_unknown'
          AND e.event->>'currency' = v_currency
          AND (e.event->>'amount')::numeric = v_amount
          AND (e.event->>'occurredOn')::date BETWEEN v_date - 7 AND v_date + 1
        ORDER BY abs((e.event->>'occurredOn')::date - v_date), e.received_at
        LIMIT 1;
        IF v_out.id IS NOT NULL THEN
          v_out.source_id := (SELECT (r.reason_params->>'sourceAccountId')::uuid FROM public.inbound_emails r WHERE r.id = v_out.id);
        END IF;
      END IF;
      IF v_out.id IS NOT NULL AND v_out.source_id IS NOT NULL AND v_out.source_id <> v_account THEN
        PERFORM public.app_error('ybank.own_transfer_to_confirm',
          format('Parece que es tu transferencia del %s desde %s: confírmala', to_char(v_out.date, 'DD/MM/YYYY'),
                 (SELECT a.name FROM public.accounts a WHERE a.id = v_out.source_id)),
          jsonb_build_object(CASE WHEN v_out.kind = 'transaction' THEN 'transactionId' ELSE 'outgoingEmailId' END, v_out.id,
                             'sourceAccountId', v_out.source_id,
                             'sourceAccountName', (SELECT a.name FROM public.accounts a WHERE a.id = v_out.source_id),
                             'destinationAccountId', v_account, 'date', v_out.date),
          'check_violation');
      END IF;
      v_tx := jsonb_build_object('type', 'income', 'account_id', v_account, 'payment_method', 'transfer',
                                 'description', coalesce(v_label, 'Transferencia recibida'));
    WHEN 'reversal' THEN
      v_tx := jsonb_build_object('type', 'income', 'account_id', v_account, 'payment_method', 'card',
                                 'description', coalesce(v_label, 'Reverso'));
    WHEN 'cash_withdrawal' THEN
      SELECT CASE WHEN count(*) = 1 THEN min(a.id::text)::uuid END INTO v_other
      FROM public.accounts a
      WHERE a.user_id = p_user AND a.is_active AND a.type = 'cash' AND a.currency::text = v_currency;
      IF v_other IS NULL THEN
        PERFORM public.app_error('ybank.no_cash_account', format('Retiro de cajero: no hay una única cuenta de efectivo en %s', v_currency), jsonb_build_object('currency', v_currency), 'no_data_found');
      END IF;
      v_tx := jsonb_build_object('type', 'transfer', 'account_id', v_account, 'transfer_to_account_id', v_other,
                                 'payment_method', 'cash',
                                 'description', 'Retiro de cajero' || coalesce(' · ' || nullif(p_event->>'merchant', ''), ''));
    WHEN 'transfer_out' THEN
      -- To one of the user's own accounts when the counterparty is recognised, otherwise to a
      -- third party (save_transaction applies the DGII tax).
      v_other := CASE WHEN v_other_last4 IS NOT NULL THEN public.ingest_find_account(p_user, v_other_last4, v_currency) END;
      -- Destination digits unknown: the beneficiary nickname ("cliente apap") may still say it is
      -- the user's own account (doc 06 §5.6). A nickname the user confirmed records on its own;
      -- a nickname that starts like the user's first name goes to review with a suggestion.
      IF v_other IS NULL AND nullif(p_event->>'counterpartyName', '') IS NOT NULL THEN
        SELECT b.account_id INTO v_other
        FROM public.beneficiary_aliases b JOIN public.accounts a ON a.id = b.account_id
        WHERE b.user_id = p_user AND b.nickname_key = public.normalize_nickname(p_event->>'counterpartyName')
          AND a.is_active AND a.currency::text = v_currency;
        IF v_other IS NULL AND public.nickname_is_own(p_user, p_event->>'counterpartyName') THEN
          v_suggest := public.nickname_bank_account(p_user, p_event->>'counterpartyName', v_currency);
          PERFORM public.app_error('ybank.own_account_to_confirm',
            format('La transferencia a "%s" parece ir a una cuenta tuya: confírmala', p_event->>'counterpartyName'),
            jsonb_build_object('nickname', p_event->>'counterpartyName',
                               'suggestedAccountId', v_suggest->>'accountId', 'bankName', v_suggest->>'bankName'),
            'check_violation');
        END IF;
      END IF;
      IF v_other IS NULL AND v_other_last4 IS NULL AND nullif(p_event->>'counterpartyName', '') IS NULL THEN
        PERFORM public.app_error('ybank.transfer_destination_unknown',
          'El correo no dice a dónde fue la transferencia: dinos si fue a una cuenta tuya o a un tercero',
          jsonb_build_object('sourceAccountId', v_account,
                             'sourceAccountName', (SELECT a.name FROM public.accounts a WHERE a.id = v_account))
            -- Where the user usually sends from this account: the inbox offers it first (§5.9).
            || coalesce(public.usual_own_destination(p_user, v_account), '{}'::jsonb),
          'check_violation');
      END IF;
      v_tx := jsonb_build_object('type', 'transfer', 'account_id', v_account, 'transfer_to_account_id', v_other,
                                 'payment_method', 'transfer', 'description', coalesce(v_label, 'Transferencia enviada'));
      IF v_other IS NOT NULL THEN
        -- The same transfer, already there (entered by hand)?
        SELECT t.id INTO v_match
        FROM public.transactions t
        WHERE t.user_id = p_user
          AND t.type IN ('transfer', 'payment')
          AND t.account_id = v_account
          AND t.transfer_to_account_id = v_other
          AND coalesce(t.target_amount, t.amount) = v_amount
          AND t.date BETWEEN v_date - 3 AND v_date + 3
          AND NOT EXISTS (SELECT 1 FROM public.inbound_emails e
                          WHERE e.transaction_id = t.id AND e.event->>'eventType' = 'transfer_out')
        ORDER BY abs(t.date - v_date), t.created_at
        LIMIT 1;
        IF v_match IS NOT NULL THEN
          PERFORM set_config('ybank.ingest_paired', 'on', true);
          RETURN v_match;
        END IF;
        -- The receiving bank's email came first and was recorded as income: turn it into this
        -- transfer instead of adding a second movement. Only incomes that came from such an email.
        SELECT t.id INTO v_match
        FROM public.transactions t
        JOIN public.inbound_emails e ON e.transaction_id = t.id AND e.event->>'eventType' = 'transfer_in'
        WHERE t.user_id = p_user
          AND t.type = 'income'
          AND t.account_id = v_other
          AND t.amount = v_amount
          -- Money does not arrive before it is sent: at most a day earlier (a notice at 23:59, the
          -- sending bank's email after midnight), not three.
          AND t.date BETWEEN v_date - 1 AND v_date + 3
          -- An email that says who sent it must look like the user (a Toke from someone else is not
          -- this transfer).
          AND (nullif(e.event->>'counterpartyName', '') IS NULL OR public.nickname_is_own(p_user, e.event->>'counterpartyName'))
        ORDER BY abs(t.date - v_date), t.created_at
        LIMIT 1;
        IF v_match IS NOT NULL THEN
          v_tx := v_tx || jsonb_build_object('id', v_match);
          PERFORM set_config('ybank.ingest_paired', 'on', true);
        END IF;
      END IF;
    WHEN 'card_payment' THEN
      v_other := public.ingest_find_account(p_user, v_other_last4, v_currency);
      IF v_other IS NULL AND v_other_last4 ~ '^\d{4}$' THEN
        -- The other side may hold another currency (a US$ card paid from a peso account).
        SELECT CASE WHEN count(*) = 1 THEN min(a.currency::text) END INTO v_other_currency
        FROM public.accounts a
        WHERE a.user_id = p_user AND a.is_active AND a.last_4_digits = v_other_last4;
        IF v_other_currency IS NOT NULL AND v_other_currency <> v_currency THEN
          PERFORM public.app_error('ybank.cross_currency_card_payment', format('Pago de tarjeta entre monedas (%s desde una cuenta en %s): confírmalo con la tasa del banco', v_currency, v_other_currency), jsonb_build_object('currency', v_currency, 'accountCurrency', v_other_currency), 'check_violation');
        END IF;
      END IF;
      IF v_other IS NULL THEN
        PERFORM public.app_error('ybank.counterparty_not_found', format('No encontramos la otra cuenta del pago (terminada en %s)', coalesce(v_other_last4, '(sin número)')), jsonb_build_object('last4', coalesce(v_other_last4, '(sin número)')), 'no_data_found');
      END IF;
      -- The email may come from the card (payment received) or from the bank account (payment sent).
      IF (SELECT a.type FROM public.accounts a WHERE a.id = v_account) = 'credit_card' THEN
        v_tx := jsonb_build_object('account_id', v_other, 'transfer_to_account_id', v_account);
      ELSE
        v_tx := jsonb_build_object('account_id', v_account, 'transfer_to_account_id', v_other);
      END IF;
      IF (SELECT a.type FROM public.accounts a WHERE a.id = (v_tx->>'transfer_to_account_id')::uuid) <> 'credit_card' THEN
        PERFORM public.app_error('ybank.card_payment_without_card', 'El pago de tarjeta no tiene una tarjeta de destino', '{}'::jsonb, 'check_violation');
      END IF;
      v_tx := v_tx || jsonb_build_object('type', 'transfer', 'payment_method', 'transfer', 'description', 'Pago de tarjeta');
    ELSE
      PERFORM public.app_error('ybank.event_not_recordable', format('Este tipo de aviso no se registra solo (%s)', coalesce(v_kind, 'sin tipo')), jsonb_build_object('eventType', coalesce(v_kind, 'sin tipo')), 'check_violation');
  END CASE;

  v_tx := v_tx || jsonb_build_object('amount', v_amount, 'date', v_date);

  -- Living ingest: a readable name, a category and tags (what the person taught, the RD merchant
  -- catalog, then a template). Never the amounts or the accounts.
  v_enrich := public.ingest_enrich(p_user, p_event, v_tx);
  v_tx := v_tx || jsonb_build_object('description', v_enrich->>'description')
               || CASE WHEN v_enrich->>'category_id' IS NOT NULL
                       THEN jsonb_build_object('category_id', v_enrich->>'category_id') ELSE '{}'::jsonb END;

  -- Act as the owner. Transaction-local, and rolled back with the caller's subtransaction on error.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
  PERFORM set_config('ybank.match_key', coalesce(v_enrich->>'match_key', ''), true);
  v_id := public.save_transaction(v_tx);
  PERFORM set_config('ybank.match_key', '', true);
  -- Added to whatever tags the movement had (a paired income keeps its own).
  INSERT INTO public.transaction_tags (transaction_id, tag_id)
  SELECT v_id, t::uuid FROM jsonb_array_elements_text(coalesce(v_enrich->'tag_ids', '[]'::jsonb)) t
  ON CONFLICT DO NOTHING;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN v_id;
END $function$;

CREATE OR REPLACE FUNCTION public.ingest_bank_transaction(p_email_id uuid, p_result jsonb, p_msg_id bigint DEFAULT NULL::bigint)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_email public.inbound_emails%ROWTYPE;
  v_status text := p_result->>'status';
  v_final text;
  v_reason text := p_result->>'reason';
  v_tx uuid;
  v_user uuid;
  v_code text;
  v_params jsonb;
  v_detail text;
BEGIN
  SELECT e.user_id INTO v_user FROM public.inbound_emails e WHERE e.id = p_email_id;
  IF NOT FOUND THEN
    PERFORM public.app_error('ybank.inbound_email_not_found', 'Correo no encontrado', jsonb_build_object('emailId', p_email_id), 'no_data_found');
  END IF;
  -- Both sides of one transfer must not be recorded concurrently.
  PERFORM pg_advisory_xact_lock(hashtext('ybank.ingest'), hashtext(v_user::text));

  SELECT * INTO v_email FROM public.inbound_emails e WHERE e.id = p_email_id FOR UPDATE;

  IF v_email.status = 'queued' THEN
    IF v_status IS NULL OR v_status NOT IN ('parsed', 'needs_review', 'ignored', 'unknown_template') THEN
      PERFORM public.app_error('ybank.invalid_parse_status', 'Resultado del lector no válido', jsonb_build_object('status', v_status), 'check_violation');
    END IF;

    v_final := v_status;
    IF v_status = 'parsed' THEN
      BEGIN
        PERFORM set_config('ybank.ingest_paired', 'off', true);
        -- Rolled back with the movement if recording fails (subtransaction).
        PERFORM set_config('ybank.origin', 'email_auto', true);
        v_tx := public.ingest_record_event(v_email.user_id, p_result->'event');
        PERFORM set_config('ybank.origin', '', true);
        v_final := 'recorded';
        -- Set by ingest_record_event when it reused an existing movement (rolled back with it on error).
        IF current_setting('ybank.ingest_paired', true) = 'on' THEN
          v_reason := 'paired_with_existing_movement';
        ELSIF current_setting('ybank.ingest_paired', true) = 'deleted' THEN
          v_final := 'ignored';
          v_reason := 'repeat_of_deleted_movement';
        END IF;
      EXCEPTION WHEN OTHERS THEN
        -- Never lost, never guessed: the user sees why and decides. A keyed error gives the
        -- screen a code + parameters to translate, and keeps its Spanish text as the reason.
        GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
        v_final := 'needs_review';
        v_reason := SQLERRM;
        -- app_error's DETAIL is jsonb text, so its keys come out sorted: {"code": ..., "params": ...}.
        -- Checked before casting so a foreign, non-JSON detail cannot break this handler.
        IF v_detail LIKE '{"code": "ybank.%' THEN
          v_code := substr((v_detail::jsonb)->>'code', 7);
          v_params := (v_detail::jsonb)->'params';
        ELSE
          v_code := 'unexpected_error';
        END IF;
      END;
    END IF;

    -- Reasons that come from the parser get a code too (doc 06 §3.3).
    v_code := coalesce(v_code, public.ingest_reason_code(v_reason));
    v_params := coalesce(v_params, public.ingest_reason_params(v_reason));

    UPDATE public.inbound_emails SET
      status = v_final,
      transaction_id = v_tx,
      parser_version = p_result->>'parserVersion',
      bank_id = p_result->>'bankId',
      template_id = p_result->>'templateId',
      confidence = nullif(p_result->>'confidence', '')::numeric,
      reason = v_reason,
      reason_code = v_code,
      reason_params = v_params,
      last_error = NULL,
      event = p_result->'event',
      trace = p_result->'trace',
      -- Plain text only for emails waiting in the user's inbox (never security notices, and
      -- dropped once recorded or ignored so DB space stays lean).
      body_text = CASE
        WHEN v_final IN ('needs_review', 'unknown_template', 'failed')
         AND p_result->>'reason' IS DISTINCT FROM 'security_notice'
        THEN left(nullif(p_result->>'bodyText', ''), 20000)
        ELSE NULL END,
      -- Only Google's own confirmation links (a forged email cannot plant a phishing link).
      confirmation_url = CASE
        WHEN v_final = 'ignored' AND p_result->>'actionUrl' ~ '^https://(mail-settings|mail)\.google\.com/mail/'
        THEN p_result->>'actionUrl' END,
      processed_at = now()
    WHERE id = p_email_id;
  ELSE
    v_final := v_email.status;
  END IF;

  IF p_msg_id IS NOT NULL THEN
    PERFORM pgmq.delete('inbound_emails', p_msg_id);
  END IF;
  RETURN v_final;
END $function$;
