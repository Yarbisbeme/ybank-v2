-- Each pending email is confirmed on its own (doc 06 §5.4, §5.6; owner's decision 2026-12-01).
--
-- Confirming one email taught YBank the account digits (or the beneficiary nickname) and put the
-- user's other pending emails with them back in the queue, where they were recorded without the
-- user's confirmation: on staging, confirming a payroll deposit recorded an ATM withdrawal a minute
-- later. What is learned now applies only to emails that arrive afterwards; pending ones stay in
-- the inbox, where the form already suggests the learned account (account_digit_aliases).
--
-- ingest_learn_digits keeps its signature and now returns how many pending emails match the
-- digits (the screen says they now suggest the account) instead of how many were requeued.
--
-- Also: resolving an email clears its review reason, which stayed on recorded emails.

CREATE OR REPLACE FUNCTION public.ingest_learn_digits(p_user uuid, p_account uuid, p_last4 text, p_source text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_currency text;
  v_count integer := 0;
BEGIN
  SELECT a.currency::text INTO v_currency
  FROM public.accounts a
  WHERE a.id = p_account AND a.user_id = p_user AND a.is_active;
  IF NOT FOUND OR p_last4 IS NULL OR p_last4 !~ '^\d{4}$' THEN
    RETURN 0;
  END IF;
  -- Another account of the same currency already answers to these digits: learning would make
  -- every future match ambiguous.
  IF EXISTS (
    SELECT 1 FROM public.accounts a
    WHERE a.user_id = p_user AND a.is_active AND a.id <> p_account AND a.currency::text = v_currency
      AND (a.last_4_digits = p_last4
           OR EXISTS (SELECT 1 FROM public.account_digit_aliases d WHERE d.account_id = a.id AND d.last4 = p_last4))) THEN
    RETURN 0;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = p_account AND a.last_4_digits = p_last4) THEN
    INSERT INTO public.account_digit_aliases (account_id, user_id, last4, source)
    VALUES (p_account, p_user, p_last4, p_source)
    ON CONFLICT (account_id, last4) DO NOTHING;
  END IF;

  -- Pending emails with these digits are not reprocessed: recording them on their own moved
  -- balances the user never confirmed. They stay in the inbox, now suggesting this account.
  SELECT count(*) INTO v_count FROM public.inbound_emails e
  WHERE e.user_id = p_user AND e.status = 'needs_review'
    AND e.event->>'accountLast4' = p_last4 AND e.event->>'currency' = v_currency;
  RETURN v_count;
END $function$;

CREATE OR REPLACE FUNCTION public.resolve_inbound_email(p_email_id uuid, p_status text, p_transaction_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_event jsonb;
  v_account uuid;
  v_account_currency text;
  v_dest uuid;
  v_dest_currency text;
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  IF p_status NOT IN ('recorded', 'dismissed') OR (p_status = 'recorded') <> (p_transaction_id IS NOT NULL) THEN
    PERFORM public.app_error('ybank.invalid_resolution', 'Resolución no válida', '{}'::jsonb, 'check_violation');
  END IF;
  IF p_transaction_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.transactions t WHERE t.id = p_transaction_id AND t.user_id = v_user) THEN
    PERFORM public.app_error('ybank.transaction_not_found', 'Movimiento no encontrado', '{}'::jsonb, 'no_data_found');
  END IF;

  -- The row lock serialises two confirmations of the same email; the second one fails here and
  -- rolls back the movement it created.
  -- Resolved: the review reason no longer applies (it showed "error inesperado" on recorded emails).
  UPDATE public.inbound_emails SET status = p_status, transaction_id = p_transaction_id, processed_at = now(),
    reason = NULL, reason_code = NULL, reason_params = NULL
  WHERE id = p_email_id AND user_id = v_user AND status IN ('needs_review', 'unknown_template', 'failed')
  RETURNING event INTO v_event;
  IF NOT FOUND THEN
    PERFORM public.app_error('ybank.email_already_resolved', 'Este correo ya fue resuelto o no existe', '{}'::jsonb, 'no_data_found');
  END IF;

  -- Learn the digits the email used for the account the user chose. Card payments involve two
  -- accounts and teach nothing; a currency mismatch teaches nothing either.
  IF p_status = 'recorded'
     AND v_event->>'eventType' IN ('purchase', 'fee', 'bill_payment', 'cash_withdrawal', 'transfer_out', 'transfer_in', 'reversal')
     AND v_event->>'accountLast4' ~ '^\d{4}$' THEN
    SELECT t.account_id, a.currency::text INTO v_account, v_account_currency
    FROM public.transactions t JOIN public.accounts a ON a.id = t.account_id
    WHERE t.id = p_transaction_id;
    IF v_account_currency = v_event->>'currency' THEN
      PERFORM public.ingest_learn_digits(v_user, v_account, v_event->>'accountLast4', 'learned');
    END IF;
  END IF;

  -- A transfer confirmed to one of the user's accounts teaches its beneficiary nickname and the
  -- destination digits (doc 06 §5.6). Only new emails use them: other pending emails stay for the
  -- user to confirm one by one (owner's decision, 2026-12-01).
  IF p_status = 'recorded' AND v_event->>'eventType' = 'transfer_out'
     AND public.normalize_nickname(v_event->>'counterpartyName') IS NOT NULL THEN
    SELECT t.transfer_to_account_id, a.currency::text INTO v_dest, v_dest_currency
    FROM public.transactions t JOIN public.accounts a ON a.id = t.transfer_to_account_id
    WHERE t.id = p_transaction_id;
    IF v_dest IS NOT NULL AND v_dest_currency = v_event->>'currency' THEN
      INSERT INTO public.beneficiary_aliases (user_id, nickname_key, account_id)
      VALUES (v_user, public.normalize_nickname(v_event->>'counterpartyName'), v_dest)
      ON CONFLICT (user_id, nickname_key) DO UPDATE SET account_id = EXCLUDED.account_id;
      IF v_event->>'counterpartyLast4' ~ '^[0-9]{4}$' THEN
        PERFORM public.ingest_learn_digits(v_user, v_dest, v_event->>'counterpartyLast4', 'learned');
      END IF;
    END IF;
  END IF;
END $function$;

-- Emails already resolved by the user still carry the reason they were waiting for. Recorded
-- emails the pipeline paired with an existing movement keep theirs (it is not a review reason).
-- inbound_emails only: no balance trigger involved.
UPDATE public.inbound_emails SET reason = NULL, reason_code = NULL, reason_params = NULL
WHERE status IN ('recorded', 'dismissed') AND reason_code IS NOT NULL
  AND reason_code <> 'paired_with_existing_movement';
