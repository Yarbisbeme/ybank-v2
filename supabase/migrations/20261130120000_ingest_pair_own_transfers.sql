-- I4b: a transfer between the user's own accounts at two banks must exist ONCE (doc 06 §5.2).
-- It may arrive as one email (only the sending bank notifies) or two (sent + received), in any
-- order, and the user may have entered it by hand first.
--
--   received, a transfer into that account already exists -> paired with it (no extra income)
--   sent to an own account, that transfer already exists  -> paired with it (no second transfer)
--   sent to an own account, the "received" email came first -> that income becomes the transfer
--
-- A match needs: same destination account, same amount that arrived, dates at most 3 days apart,
-- and a movement not already claimed by another email of the same kind (two real transfers of
-- the same amount are never merged into one). Emails of one user are processed one at a time
-- (advisory lock), so both sides of a transfer cannot be recorded concurrently.

CREATE OR REPLACE FUNCTION public.ingest_record_event(p_user uuid, p_event jsonb)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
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
  v_label text;
  v_tx jsonb;
  v_id uuid;
BEGIN
  IF v_amount IS NULL OR v_amount <= 0 OR v_currency IS NULL OR v_date IS NULL THEN
    RAISE EXCEPTION 'Evento incompleto' USING ERRCODE = 'check_violation';
  END IF;
  v_account := public.ingest_find_account(p_user, v_last4, v_currency);
  IF v_account IS NULL THEN
    RAISE EXCEPTION 'No encontramos una cuenta % terminada en %', v_currency, coalesce(v_last4, '(sin número)')
      USING ERRCODE = 'no_data_found';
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
        AND t.date BETWEEN v_date - 3 AND v_date + 3
        AND NOT EXISTS (SELECT 1 FROM public.inbound_emails e
                        WHERE e.transaction_id = t.id AND e.event->>'eventType' = 'transfer_in')
      ORDER BY abs(t.date - v_date), t.created_at
      LIMIT 1;
      IF v_match IS NOT NULL THEN
        PERFORM set_config('ybank.ingest_paired', 'on', true);
        RETURN v_match;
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
        RAISE EXCEPTION 'Retiro de cajero: no hay una única cuenta de efectivo en %', v_currency
          USING ERRCODE = 'no_data_found';
      END IF;
      v_tx := jsonb_build_object('type', 'transfer', 'account_id', v_account, 'transfer_to_account_id', v_other,
                                 'payment_method', 'cash',
                                 'description', 'Retiro de cajero' || coalesce(' · ' || nullif(p_event->>'merchant', ''), ''));
    WHEN 'transfer_out' THEN
      -- To one of the user's own accounts when the counterparty is recognised, otherwise to a
      -- third party (save_transaction applies the DGII tax).
      v_other := CASE WHEN v_other_last4 IS NOT NULL THEN public.ingest_find_account(p_user, v_other_last4, v_currency) END;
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
          RAISE EXCEPTION 'Pago de tarjeta entre monedas (% desde una cuenta en %): confírmalo con la tasa del banco',
            v_currency, v_other_currency USING ERRCODE = 'check_violation';
        END IF;
      END IF;
      IF v_other IS NULL THEN
        RAISE EXCEPTION 'No encontramos la otra cuenta del pago (terminada en %)', coalesce(v_other_last4, '(sin número)')
          USING ERRCODE = 'no_data_found';
      END IF;
      -- The email may come from the card (payment received) or from the bank account (payment sent).
      IF (SELECT a.type FROM public.accounts a WHERE a.id = v_account) = 'credit_card' THEN
        v_tx := jsonb_build_object('account_id', v_other, 'transfer_to_account_id', v_account);
      ELSE
        v_tx := jsonb_build_object('account_id', v_account, 'transfer_to_account_id', v_other);
      END IF;
      IF (SELECT a.type FROM public.accounts a WHERE a.id = (v_tx->>'transfer_to_account_id')::uuid) <> 'credit_card' THEN
        RAISE EXCEPTION 'El pago de tarjeta no tiene una tarjeta de destino' USING ERRCODE = 'check_violation';
      END IF;
      v_tx := v_tx || jsonb_build_object('type', 'transfer', 'payment_method', 'transfer', 'description', 'Pago de tarjeta');
    ELSE
      RAISE EXCEPTION 'Este tipo de aviso no se registra solo (%)', coalesce(v_kind, 'sin tipo') USING ERRCODE = 'check_violation';
  END CASE;

  v_tx := v_tx || jsonb_build_object('amount', v_amount, 'date', v_date);

  -- Act as the owner. Transaction-local, and rolled back with the caller's subtransaction on error.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
  v_id := public.save_transaction(v_tx);
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN v_id;
END $$;

-- Same as before, plus: one user at a time, and the reason says when the email was paired with
-- a movement that already existed instead of creating one.
CREATE OR REPLACE FUNCTION public.ingest_bank_transaction(p_email_id uuid, p_result jsonb, p_msg_id bigint DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email public.inbound_emails%ROWTYPE;
  v_status text := p_result->>'status';
  v_final text;
  v_reason text := p_result->>'reason';
  v_tx uuid;
  v_user uuid;
BEGIN
  SELECT e.user_id INTO v_user FROM public.inbound_emails e WHERE e.id = p_email_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'inbound email % not found', p_email_id USING ERRCODE = 'no_data_found';
  END IF;
  -- Both sides of one transfer must not be recorded concurrently.
  PERFORM pg_advisory_xact_lock(hashtext('ybank.ingest'), hashtext(v_user::text));

  SELECT * INTO v_email FROM public.inbound_emails e WHERE e.id = p_email_id FOR UPDATE;

  IF v_email.status = 'queued' THEN
    IF v_status IS NULL OR v_status NOT IN ('parsed', 'needs_review', 'ignored', 'unknown_template') THEN
      RAISE EXCEPTION 'invalid parse status %', v_status USING ERRCODE = 'check_violation';
    END IF;

    v_final := v_status;
    IF v_status = 'parsed' THEN
      BEGIN
        PERFORM set_config('ybank.ingest_paired', 'off', true);
        v_tx := public.ingest_record_event(v_email.user_id, p_result->'event');
        v_final := 'recorded';
        -- Set by ingest_record_event when it reused an existing movement (rolled back with it on error).
        IF current_setting('ybank.ingest_paired', true) = 'on' THEN
          v_reason := 'paired_with_existing_movement';
        END IF;
      EXCEPTION WHEN OTHERS THEN
        -- Never lost, never guessed: the user sees why and decides.
        v_final := 'needs_review';
        v_reason := SQLERRM;
      END;
    END IF;

    UPDATE public.inbound_emails SET
      status = v_final,
      transaction_id = v_tx,
      parser_version = p_result->>'parserVersion',
      bank_id = p_result->>'bankId',
      template_id = p_result->>'templateId',
      confidence = nullif(p_result->>'confidence', '')::numeric,
      reason = v_reason,
      last_error = NULL,
      event = p_result->'event',
      trace = p_result->'trace',
      processed_at = now()
    WHERE id = p_email_id;
  ELSE
    v_final := v_email.status;
  END IF;

  IF p_msg_id IS NOT NULL THEN
    PERFORM pgmq.delete('inbound_emails', p_msg_id);
  END IF;
  RETURN v_final;
END $$;
