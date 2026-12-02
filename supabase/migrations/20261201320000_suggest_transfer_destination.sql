-- "¿A dónde fue?" learns from the user's answers (doc 06 §5.9, owner's request 2026-12-01).
--
-- Scotiabank's "a terceros" email never says the destination, so every such transfer waits for the
-- user, and nothing in the email can be learned. The user's own history can: the inbox now offers
-- the account they usually send to from that source account (suggestedAccountId /
-- suggestedAccountName in reason_params). Only a suggestion: nothing is recorded until they confirm.

-- The own account the user most often transferred to from p_source in the last 180 days, at
-- another bank (an email like Scotiabank's "a terceros" always goes to another bank, so a payment
-- to a card at the same bank does not count), active and in the same currency. Ties: the most
-- recent. NULL without history.
CREATE FUNCTION public.usual_own_destination(p_user uuid, p_source uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT jsonb_build_object('suggestedAccountId', d.id, 'suggestedAccountName', d.name)
  FROM public.transactions t
  JOIN public.accounts s ON s.id = t.account_id
  JOIN public.accounts d ON d.id = t.transfer_to_account_id
  WHERE t.user_id = p_user
    AND t.account_id = p_source
    AND t.type = 'transfer'
    AND t.transfer_kind = 'own_accounts'
    AND t.date >= public.today_rd() - 180
    AND d.is_active
    AND d.currency = s.currency
    AND d.institution_id IS DISTINCT FROM s.institution_id
  GROUP BY d.id, d.name
  ORDER BY count(*) DESC, max(t.date) DESC, d.id
  LIMIT 1
$$;

-- Internal: it takes a user id, so users do not call it (ingest_record_event runs as the pipeline).
REVOKE ALL ON FUNCTION public.usual_own_destination(uuid, uuid) FROM PUBLIC, anon, authenticated;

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
BEGIN
  IF v_amount IS NULL OR v_amount <= 0 OR v_currency IS NULL OR v_date IS NULL THEN
    PERFORM public.app_error('ybank.event_incomplete', 'Evento incompleto', '{}'::jsonb, 'check_violation');
  END IF;
  IF v_last4 IS NOT NULL THEN
    v_account := public.ingest_find_account(p_user, v_last4, v_currency);
    IF v_account IS NULL THEN
      PERFORM public.app_error('ybank.account_not_found_by_digits', format('No encontramos una cuenta %s terminada en %s', v_currency, v_last4), jsonb_build_object('currency', v_currency, 'last4', v_last4), 'no_data_found');
    END IF;
  ELSE
    -- The email does not name the account: the user's only checking/savings account at that bank.
    v_account := public.ingest_find_bank_account(p_user, p_event->>'bankId', v_currency);
    IF v_account IS NULL THEN
      PERFORM public.app_error('ybank.account_missing_in_email', format('El correo no dice la cuenta y no tienes una sola cuenta %s en este banco', v_currency), jsonb_build_object('currency', v_currency), 'no_data_found');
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
        AND t.date BETWEEN v_date - 7 AND v_date + 3
        AND NOT EXISTS (SELECT 1 FROM public.inbound_emails e
                        WHERE e.transaction_id = t.id AND e.event->>'eventType' = 'transfer_in')
      ORDER BY abs(t.date - v_date), t.created_at
      LIMIT 1;
      IF v_match IS NOT NULL THEN
        PERFORM set_config('ybank.ingest_paired', 'on', true);
        RETURN v_match;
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
      -- Destination digits unknown: the beneficiary nickname ("yarbis apap") may still say it is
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
          AND t.date BETWEEN v_date - 3 AND v_date + 3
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

  -- Act as the owner. Transaction-local, and rolled back with the caller's subtransaction on error.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
  v_id := public.save_transaction(v_tx);
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN v_id;
END $function$;
