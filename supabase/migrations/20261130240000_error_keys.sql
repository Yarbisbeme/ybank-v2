-- Stable error keys for i18n (doc 07 P6, agreed with the UI session).
--
-- Every error a public function raises now carries:
--   MESSAGE = the Spanish text, as before   any client that shows error.message keeps working
--   DETAIL  = {"code": "ybank.<snake_case>", "params": {...}}
--             code: stable key, used as is by the translation catalogs (web and mobile)
--             params: names match the catalog placeholders ({last4}, {currency}…)
-- and keeps its previous SQLSTATE, so callers that catch by condition behave the same.
-- Backward compatible by design: a screen or app that does not translate yet still shows
-- readable text, never a raw key.
-- Only the RAISE statements change; every function body is otherwise identical
-- (generated from pg_get_functiondef). supabase/tests/error_keys.test.sql fails if a RAISE
-- without a key appears in a public function.

CREATE OR REPLACE FUNCTION public.app_error(p_key text, p_hint text, p_params jsonb DEFAULT '{}'::jsonb, p_errcode text DEFAULT 'P0001')
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION USING
    MESSAGE = p_hint,
    ERRCODE = p_errcode,
    DETAIL = jsonb_build_object('code', p_key, 'params', coalesce(p_params, '{}'::jsonb))::text;
END $$;

-- Callable by everyone: functions that run with the caller's rights (save_transaction as the
-- signed-in user) raise through it, and raising an error grants nothing.
GRANT EXECUTE ON FUNCTION public.app_error(text, text, jsonb, text) TO PUBLIC;

-- Review reasons of the email inbox, translatable: reason stays as the Spanish/detail text.
ALTER TABLE public.inbound_emails
  ADD COLUMN reason_code text CHECK (reason_code ~ '^[a-z0-9_]+$'),
  ADD COLUMN reason_params jsonb;
GRANT SELECT (reason_code, reason_params) ON public.inbound_emails TO authenticated;

-- Parser reasons (ingestion-core) -> stable code. Codes are snake_case; error keys are
-- 'ybank.<code>' and their code is stored without the prefix.
CREATE FUNCTION public.ingest_reason_code(p_reason text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_reason IS NULL THEN NULL
    WHEN p_reason ~ '^[a-z0-9_]+$' THEN p_reason
    WHEN p_reason LIKE 'unknown sender %' THEN 'unknown_sender'
    WHEN p_reason = 'no template matched' THEN 'unknown_template'
    WHEN p_reason = 'template matched but extraction failed' THEN 'extraction_failed'
    WHEN p_reason LIKE 'invalid event:%' THEN 'invalid_event'
    WHEN p_reason = 'too many attempts' THEN 'too_many_attempts'
    ELSE 'unexpected_error'
  END
$$;

CREATE FUNCTION public.ingest_reason_params(p_reason text)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE WHEN p_reason LIKE 'unknown sender %' THEN jsonb_build_object('domain', substr(p_reason, 16)) END
$$;

-- Emails already in the inbox get their code (reason_code only; no balance table is touched).
-- Keyed errors stored before this migration kept only their Spanish text: unexpected_error
-- unless the text maps, which is acceptable for the few rows in review today.
UPDATE public.inbound_emails
SET reason_code = public.ingest_reason_code(reason), reason_params = public.ingest_reason_params(reason)
WHERE reason IS NOT NULL;

CREATE OR REPLACE FUNCTION public.add_account_digits(p_account_id uuid, p_last4 text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := auth.uid();
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  IF p_last4 IS NULL OR p_last4 !~ '^\d{4}$' THEN
    PERFORM public.app_error('ybank.last4_required', 'Escribe los 4 últimos dígitos', '{}'::jsonb, 'check_violation');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = p_account_id AND a.user_id = v_user AND a.is_active) THEN
    PERFORM public.app_error('ybank.account_not_found', 'Cuenta no encontrada', '{}'::jsonb, 'no_data_found');
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.accounts a
    WHERE a.user_id = v_user AND a.is_active AND a.id <> p_account_id
      AND a.currency = (SELECT b.currency FROM public.accounts b WHERE b.id = p_account_id)
      AND (a.last_4_digits = p_last4
           OR EXISTS (SELECT 1 FROM public.account_digit_aliases d WHERE d.account_id = a.id AND d.last4 = p_last4))) THEN
    PERFORM public.app_error('ybank.account_digits_taken', format('Otra cuenta en esa moneda ya termina en %s', p_last4), jsonb_build_object('last4', p_last4), 'unique_violation');
  END IF;
  RETURN public.ingest_learn_digits(v_user, p_account_id, p_last4, 'manual');
END $function$;

CREATE OR REPLACE FUNCTION public.complete_onboarding(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_full_name text := btrim(coalesce(p->>'full_name', ''));
  v_currency public.currency_code := coalesce(nullif(p->>'currency', ''), 'DOP')::public.currency_code;
  v_account_name text := btrim(coalesce(p->>'account_name', ''));
  v_institution uuid := nullif(p->>'institution_id', '')::uuid;
  v_type public.account_type := coalesce(nullif(p->>'account_type', ''), 'savings')::public.account_type;
  v_balance numeric := coalesce(nullif(p->>'initial_balance', '')::numeric, 0);
  v_done boolean;
  v_primary uuid;
  v_account uuid;
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;

  -- Serialise concurrent submits of the same user (double click, two tabs).
  PERFORM pg_advisory_xact_lock(hashtext('complete_onboarding:' || v_user::text));

  SELECT pr.onboarding_completed, pr.primary_account_id INTO v_done, v_primary
  FROM public.profiles pr WHERE pr.id = v_user;
  IF coalesce(v_done, false) THEN
    RETURN v_primary;
  END IF;

  IF v_full_name = '' THEN
    PERFORM public.app_error('ybank.name_required', 'El nombre es requerido', '{}'::jsonb, 'check_violation');
  END IF;
  IF v_account_name = '' THEN
    PERFORM public.app_error('ybank.account_name_required', 'El nombre de la cuenta es requerido', '{}'::jsonb, 'check_violation');
  END IF;
  IF v_type NOT IN ('checking', 'savings', 'cash') THEN
    -- Cards need a limit and investments other fields; they are added later from Cuentas.
    PERFORM public.app_error('ybank.onboarding_account_type_invalid', 'Tipo de cuenta no válido para el inicio', '{}'::jsonb, 'check_violation');
  END IF;
  IF v_type <> 'cash' AND (v_institution IS NULL OR NOT EXISTS (SELECT 1 FROM public.institutions i WHERE i.id = v_institution)) THEN
    PERFORM public.app_error('ybank.institution_required', 'Selecciona una institución financiera', '{}'::jsonb, 'check_violation');
  END IF;

  INSERT INTO public.accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, is_active)
  VALUES (v_user, v_institution, v_account_name, v_type, v_currency, v_balance, v_balance, true)
  RETURNING id INTO v_account;

  INSERT INTO public.profiles (id, full_name, currency_preference, onboarding_completed, primary_account_id)
  VALUES (v_user, v_full_name, v_currency, true, v_account)
  ON CONFLICT (id) DO UPDATE SET
    full_name = EXCLUDED.full_name,
    currency_preference = EXCLUDED.currency_preference,
    onboarding_completed = true,
    primary_account_id = EXCLUDED.primary_account_id;

  RETURN v_account;
END $function$;

CREATE OR REPLACE FUNCTION public.create_credit_card(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_currency public.currency_code := coalesce(nullif(p->>'currency', ''), 'DOP')::public.currency_code;
  v_other public.currency_code;
  v_limit numeric := nullif(p->>'credit_limit', '')::numeric;
  v_available numeric := coalesce(nullif(p->>'available', '')::numeric, v_limit);
  v_dual boolean := coalesce((p->>'dual')::boolean, false);
  v_debt2 numeric := coalesce(nullif(p->>'debt_secondary', '')::numeric, 0);
  v_rate numeric := nullif(p->>'usd_rate', '')::numeric;
  v_conv numeric;
  v_primary_balance numeric;
  v_primary uuid;
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  IF btrim(coalesce(p->>'name', '')) = '' THEN
    PERFORM public.app_error('ybank.name_required', 'El nombre es requerido', '{}'::jsonb, 'check_violation');
  END IF;
  IF v_limit IS NULL OR v_limit <= 0 THEN
    PERFORM public.app_error('ybank.credit_limit_required', 'El límite de crédito es obligatorio para tarjetas de crédito', '{}'::jsonb, 'check_violation');
  END IF;
  IF v_dual AND (v_rate IS NULL OR v_rate <= 0) THEN
    PERFORM public.app_error('ybank.dual_card_rate_required', 'Se necesita la tasa para una tarjeta bimoneda', '{}'::jsonb, 'check_violation');
  END IF;

  v_other := CASE WHEN v_currency = 'DOP' THEN 'USD' ELSE 'DOP' END;
  v_conv := CASE WHEN NOT v_dual THEN 0 WHEN v_currency = 'DOP' THEN v_rate ELSE 1 / v_rate END;
  v_primary_balance := v_available - v_limit + greatest(0, v_debt2) * v_conv;

  INSERT INTO public.accounts
    (user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance,
     last_4_digits, network, cutoff_day, payoff_day, is_active)
  VALUES
    (v_user, nullif(p->>'institution_id', '')::uuid, btrim(p->>'name'), 'credit_card', v_currency, v_limit,
     v_primary_balance, v_primary_balance, nullif(p->>'last_4_digits', ''), nullif(lower(p->>'network'), ''),
     nullif(p->>'cutoff_day', '')::int, nullif(p->>'payoff_day', '')::int, true)
  RETURNING id INTO v_primary;

  IF v_dual THEN
    INSERT INTO public.accounts
      (user_id, institution_id, name, type, currency, initial_balance, current_balance,
       last_4_digits, network, cutoff_day, payoff_day, is_active, linked_card_id)
    VALUES
      (v_user, nullif(p->>'institution_id', '')::uuid, btrim(p->>'name') || ' ' || v_other::text, 'credit_card', v_other,
       -v_debt2, -v_debt2, nullif(p->>'last_4_digits', ''), nullif(lower(p->>'network'), ''),
       nullif(p->>'cutoff_day', '')::int, nullif(p->>'payoff_day', '')::int, true, v_primary);
  END IF;

  RETURN v_primary;
END $function$;

CREATE OR REPLACE FUNCTION public.delete_transaction(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  DELETE FROM public.transactions WHERE id = p_id;
  IF NOT FOUND THEN
    PERFORM public.app_error('ybank.transaction_not_found', 'Movimiento no encontrado', '{}'::jsonb, 'no_data_found');
  END IF;
END $function$;

CREATE OR REPLACE FUNCTION public.enforce_transaction_account_ownership()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_owner uuid;
BEGIN
  SELECT a.user_id INTO v_owner FROM public.accounts a WHERE a.id = NEW.account_id;
  IF v_owner IS DISTINCT FROM NEW.user_id THEN
    PERFORM public.app_error('ybank.account_not_owned', 'La cuenta no es tuya', jsonb_build_object('accountId', NEW.account_id), 'insufficient_privilege');
  END IF;

  IF NEW.transfer_to_account_id IS NOT NULL THEN
    SELECT a.user_id INTO v_owner FROM public.accounts a WHERE a.id = NEW.transfer_to_account_id;
    IF v_owner IS DISTINCT FROM NEW.user_id THEN
      PERFORM public.app_error('ybank.destination_account_not_owned', 'La cuenta destino no es tuya', jsonb_build_object('accountId', NEW.transfer_to_account_id), 'insufficient_privilege');
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.guard_account_balances()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  -- Depth 1 = the UPDATE came straight from a client statement, not from another trigger.
  IF pg_trigger_depth() = 1
     AND current_user IN ('authenticated', 'anon')
     AND (NEW.current_balance IS DISTINCT FROM OLD.current_balance
          OR NEW.initial_balance IS DISTINCT FROM OLD.initial_balance) THEN
    PERFORM public.app_error('ybank.balance_change_not_allowed', 'Los saldos solo cambian con movimientos', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.handle_transaction_before_changes()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_rate numeric;
  v_old_dest_amount numeric;
  v_final boolean := coalesce(current_setting('ybank.amounts_final', true), '') = 'on';
BEGIN
  -- Phase 1: undo OLD's effect on balances (UPDATE / DELETE).
  IF (TG_OP = 'DELETE' OR TG_OP = 'UPDATE') THEN
    -- Same fallback as phase 3: undoing and re-applying a row must cancel out exactly.
    v_old_dest_amount := COALESCE(OLD.target_amount, OLD.amount);

    IF OLD.type = 'expense' THEN
      UPDATE public.accounts SET current_balance = current_balance + OLD.amount WHERE id = OLD.account_id;
    ELSIF OLD.type = 'income' THEN
      UPDATE public.accounts SET current_balance = current_balance - OLD.amount WHERE id = OLD.account_id;
    ELSIF (OLD.type = 'transfer' OR OLD.type = 'payment') THEN
      UPDATE public.accounts SET current_balance = current_balance + OLD.amount WHERE id = OLD.account_id;
      IF OLD.transfer_to_account_id IS NOT NULL THEN
        UPDATE public.accounts SET current_balance = current_balance - v_old_dest_amount WHERE id = OLD.transfer_to_account_id;
      END IF;
    END IF;
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    NEW.transfer_kind := public.classify_transfer(NEW.type, NEW.description, NEW.account_id, NEW.transfer_to_account_id);
  END IF;

  -- Phase 2: derive amounts for transfers/payments, unless save_transaction() already did.
  IF NOT v_final AND (
     (TG_OP = 'INSERT' AND NEW.type IN ('transfer', 'payment')) OR
     (TG_OP = 'UPDATE' AND NEW.type IN ('transfer', 'payment') AND OLD.type NOT IN ('transfer', 'payment'))) THEN

    IF NEW.exchange_rate IS NOT NULL AND NEW.target_amount IS NULL THEN
      PERFORM public.app_error('ybank.cross_currency_target_required', 'Una transferencia entre monedas necesita el monto de destino', jsonb_build_object('exchangeRate', NEW.exchange_rate), 'check_violation');
    END IF;

    SELECT t.rate INTO v_rate FROM public.transfer_tax_rule(NEW.date, NEW.transfer_kind) t;

    IF NEW.exchange_rate IS NULL THEN
      NEW.target_amount := NEW.amount;
    END IF;
    IF v_rate IS NOT NULL THEN
      NEW.amount := NEW.amount + round(NEW.amount * v_rate, 2);
    END IF;
  END IF;

  -- Phase 3: apply NEW's effect on balances (INSERT / UPDATE).
  IF (TG_OP = 'INSERT' OR TG_OP = 'UPDATE') THEN
    IF NEW.type = 'expense' THEN
      UPDATE public.accounts SET current_balance = current_balance - NEW.amount WHERE id = NEW.account_id;
    ELSIF NEW.type = 'income' THEN
      UPDATE public.accounts SET current_balance = current_balance + NEW.amount WHERE id = NEW.account_id;
    ELSIF (NEW.type = 'transfer' OR NEW.type = 'payment') THEN
      UPDATE public.accounts SET current_balance = current_balance - NEW.amount WHERE id = NEW.account_id;
      IF NEW.transfer_to_account_id IS NOT NULL THEN
        UPDATE public.accounts SET current_balance = current_balance + COALESCE(NEW.target_amount, NEW.amount) WHERE id = NEW.transfer_to_account_id;
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  ELSE
    RETURN NEW;
  END IF;
END;
$function$;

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
        v_tx := public.ingest_record_event(v_email.user_id, p_result->'event');
        v_final := 'recorded';
        -- Set by ingest_record_event when it reused an existing movement (rolled back with it on error).
        IF current_setting('ybank.ingest_paired', true) = 'on' THEN
          v_reason := 'paired_with_existing_movement';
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
        PERFORM public.app_error('ybank.no_cash_account', format('Retiro de cajero: no hay una única cuenta de efectivo en %s', v_currency), jsonb_build_object('currency', v_currency), 'no_data_found');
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

CREATE OR REPLACE FUNCTION public.ingestion_receive(p_alias text, p_dedupe_key text, p_from text, p_subject text, p_sent_at timestamp with time zone, p_storage_path text)
 RETURNS TABLE(email_id uuid, is_new boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid;
  v_id uuid;
BEGIN
  IF coalesce(p_dedupe_key, '') = '' OR coalesce(p_storage_path, '') = '' THEN
    PERFORM public.app_error('ybank.receive_fields_required', 'Faltan datos del correo recibido', '{}'::jsonb, 'check_violation');
  END IF;
  SELECT a.user_id INTO v_user FROM public.ingestion_addresses a WHERE a.alias = lower(trim(p_alias));
  IF NOT FOUND THEN RETURN; END IF;

  INSERT INTO public.inbound_emails (user_id, dedupe_key, from_address, subject, sent_at, storage_path)
  VALUES (v_user, p_dedupe_key, lower(p_from), coalesce(p_subject, ''), p_sent_at, p_storage_path)
  ON CONFLICT (user_id, dedupe_key) DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    SELECT e.id INTO v_id FROM public.inbound_emails e WHERE e.user_id = v_user AND e.dedupe_key = p_dedupe_key;
    email_id := v_id; is_new := false; RETURN NEXT; RETURN;
  END IF;

  PERFORM pgmq.send('inbound_emails', jsonb_build_object('email_id', v_id));
  email_id := v_id; is_new := true; RETURN NEXT;
END $function$;

CREATE OR REPLACE FUNCTION public.link_credit_cards(p_primary uuid, p_secondary uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.accounts WHERE id = p_primary) THEN
    PERFORM public.app_error('ybank.primary_card_not_found', 'Tarjeta principal no encontrada', '{}'::jsonb, 'no_data_found');
  END IF;
  UPDATE public.accounts SET linked_card_id = p_primary WHERE id = p_secondary;
  IF NOT FOUND THEN
    PERFORM public.app_error('ybank.secondary_card_not_found', 'Tarjeta secundaria no encontrada', '{}'::jsonb, 'no_data_found');
  END IF;
END $function$;

CREATE OR REPLACE FUNCTION public.my_ingestion_address()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_alias text;
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  LOOP
    SELECT a.alias INTO v_alias FROM public.ingestion_addresses a WHERE a.user_id = v_user;
    IF FOUND THEN RETURN v_alias; END IF;
    BEGIN
      INSERT INTO public.ingestion_addresses (user_id, alias)
      VALUES (v_user, substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))
      ON CONFLICT (user_id) DO NOTHING;
    EXCEPTION WHEN unique_violation THEN
      NULL; -- alias collision: loop and draw another
    END;
  END LOOP;
END $function$;

CREATE OR REPLACE FUNCTION public.record_card_statement(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_card uuid;
  v_cut date;
  v_id uuid;
BEGIN
  SELECT coalesce(a.linked_card_id, a.id) INTO v_card FROM public.accounts a
  WHERE a.id = nullif(p->>'card_id', '')::uuid AND a.type = 'credit_card';
  IF v_card IS NULL THEN
    PERFORM public.app_error('ybank.card_not_found', 'Tarjeta no encontrada', '{}'::jsonb, 'no_data_found');
  END IF;
  v_cut := coalesce(nullif(p->>'cutoff_date', '')::date, (SELECT last_cutoff FROM public.credit_card_cycle(v_card)));
  IF v_cut IS NULL THEN
    PERFORM public.app_error('ybank.card_cutoff_missing', 'La tarjeta no tiene día de corte', '{}'::jsonb, 'check_violation');
  END IF;

  INSERT INTO public.card_statements AS cs
    (user_id, card_id, cutoff_date, statement_balance_primary, statement_balance_secondary,
     minimum_payment_primary, minimum_payment_secondary, source)
  VALUES
    (auth.uid(), v_card, v_cut,
     nullif(p->>'statement_balance_primary', '')::numeric, nullif(p->>'statement_balance_secondary', '')::numeric,
     nullif(p->>'minimum_payment_primary', '')::numeric, nullif(p->>'minimum_payment_secondary', '')::numeric,
     coalesce(nullif(p->>'source', ''), 'manual'))
  ON CONFLICT (card_id, cutoff_date) DO UPDATE SET
    statement_balance_primary   = coalesce(EXCLUDED.statement_balance_primary, cs.statement_balance_primary),
    statement_balance_secondary = coalesce(EXCLUDED.statement_balance_secondary, cs.statement_balance_secondary),
    minimum_payment_primary     = coalesce(EXCLUDED.minimum_payment_primary, cs.minimum_payment_primary),
    minimum_payment_secondary   = coalesce(EXCLUDED.minimum_payment_secondary, cs.minimum_payment_secondary),
    source = EXCLUDED.source
  RETURNING id INTO v_id;
  RETURN v_id;
END $function$;

CREATE OR REPLACE FUNCTION public.requeue_inbound_emails(p_statuses text[] DEFAULT ARRAY['needs_review'::text, 'unknown_template'::text, 'failed'::text], p_bank_id text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_count integer := 0;
  v_id uuid;
BEGIN
  IF p_statuses && ARRAY['recorded', 'dismissed'] THEN
    PERFORM public.app_error('ybank.requeue_not_allowed', 'Los correos registrados o descartados no se reprocesan', '{}'::jsonb, 'check_violation');
  END IF;
  FOR v_id IN
    UPDATE public.inbound_emails e SET status = 'queued', attempts = 0, last_error = NULL
    WHERE e.status = ANY (p_statuses) AND (p_bank_id IS NULL OR e.bank_id = p_bank_id)
    RETURNING e.id
  LOOP
    PERFORM pgmq.send('inbound_emails', jsonb_build_object('email_id', v_id));
    v_count := v_count + 1;
  END LOOP;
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
  UPDATE public.inbound_emails SET status = p_status, transaction_id = p_transaction_id, processed_at = now()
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
END $function$;

CREATE OR REPLACE FUNCTION public.save_transaction(p_tx jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_id uuid := nullif(p_tx->>'id', '')::uuid;
  v_type public.transaction_type := (p_tx->>'type')::public.transaction_type;
  v_account uuid := nullif(p_tx->>'account_id', '')::uuid;
  v_dest uuid := nullif(p_tx->>'transfer_to_account_id', '')::uuid;
  v_amount numeric := (p_tx->>'amount')::numeric;
  v_target numeric := nullif(p_tx->>'target_amount', '')::numeric;
  v_rate_fx numeric := nullif(p_tx->>'exchange_rate', '')::numeric;
  v_date date := coalesce(nullif(p_tx->>'date', '')::date, public.today_rd());
  v_category uuid := nullif(p_tx->>'category_id', '')::uuid;
  v_description text := coalesce(p_tx->>'description', '');
  v_payment public.payment_method := nullif(p_tx->>'payment_method', '')::public.payment_method;
  v_is_transfer boolean;
  v_src_currency text;
  v_dst_currency text;
  v_kind text;
  v_tax_rate numeric;
  v_final_amount numeric;
  v_items jsonb := coalesce(p_tx->'items', '[]'::jsonb);
  v_items_total numeric;
  v_user uuid := auth.uid();
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  IF v_type IS NULL OR v_account IS NULL THEN
    PERFORM public.app_error('ybank.type_and_account_required', 'Falta el tipo o la cuenta del movimiento', '{}'::jsonb, 'check_violation');
  END IF;
  IF v_amount IS NULL OR v_amount <= 0 THEN
    PERFORM public.app_error('ybank.amount_must_be_positive', 'El monto debe ser mayor que 0', '{}'::jsonb, 'check_violation');
  END IF;

  v_is_transfer := v_type IN ('transfer', 'payment');

  -- RLS: the caller only sees their own accounts.
  SELECT a.currency::text INTO v_src_currency FROM public.accounts a WHERE a.id = v_account;
  IF NOT FOUND THEN
    PERFORM public.app_error('ybank.account_not_found', 'Cuenta no encontrada', '{}'::jsonb, 'no_data_found');
  END IF;

  IF v_is_transfer THEN
    v_category := NULL;
    IF v_dest IS NOT NULL THEN
      IF v_dest = v_account THEN
        PERFORM public.app_error('ybank.same_account_transfer', 'La cuenta destino debe ser distinta de la de origen', '{}'::jsonb, 'check_violation');
      END IF;
      SELECT a.currency::text INTO v_dst_currency FROM public.accounts a WHERE a.id = v_dest;
      IF NOT FOUND THEN
        PERFORM public.app_error('ybank.destination_account_not_found', 'Cuenta destino no encontrada', '{}'::jsonb, 'no_data_found');
      END IF;
    END IF;

    IF v_dst_currency IS NULL OR v_dst_currency = v_src_currency THEN
      v_target := v_amount;
      v_rate_fx := NULL;
    ELSIF v_target IS NULL OR v_target <= 0 THEN
      PERFORM public.app_error('ybank.cross_currency_target_required', 'Una transferencia entre monedas necesita el monto de destino', '{}'::jsonb, 'check_violation');
    END IF;

    v_kind := public.classify_transfer(v_type, v_description, v_account, v_dest);
    SELECT t.rate INTO v_tax_rate FROM public.transfer_tax_rule(v_date, v_kind) t;
    v_final_amount := v_amount + coalesce(round(v_amount * v_tax_rate, 2), 0);
    v_items := '[]'::jsonb; -- transfer items are automatic
  ELSE
    v_dest := NULL;
    v_target := NULL;
    v_rate_fx := NULL;
    v_final_amount := v_amount;
    IF jsonb_array_length(v_items) > 0 THEN
      -- Same rule as the form: each item is a line amount (quantity is stored as 1).
      SELECT sum((i->>'unit_price')::numeric) INTO v_items_total FROM jsonb_array_elements(v_items) i;
      IF abs(v_items_total - v_amount) > 0.01 THEN
        PERFORM public.app_error('ybank.split_total_mismatch', format('La suma del desglose (%s) no coincide con el monto (%s)', v_items_total, v_amount), jsonb_build_object('itemsTotal', v_items_total, 'amount', v_amount), 'check_violation');
      END IF;
      v_category := NULL; -- split movements are categorised per item
    END IF;
  END IF;

  PERFORM set_config('ybank.amounts_final', 'on', true);

  IF v_id IS NULL THEN
    INSERT INTO public.transactions
      (user_id, account_id, transfer_to_account_id, category_id, type, amount, target_amount,
       exchange_rate, description, date, payment_method, status)
    VALUES
      (v_user, v_account, v_dest, v_category, v_type, v_final_amount, v_target,
       v_rate_fx, v_description, v_date, coalesce(v_payment, 'cash'), 'posted')
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.transactions SET
      account_id = v_account,
      transfer_to_account_id = v_dest,
      category_id = v_category,
      type = v_type,
      amount = v_final_amount,
      target_amount = v_target,
      exchange_rate = v_rate_fx,
      description = v_description,
      date = v_date,
      payment_method = coalesce(v_payment, payment_method)
    WHERE id = v_id;
    IF NOT FOUND THEN
      PERFORM public.app_error('ybank.transaction_not_found', 'Movimiento no encontrado', '{}'::jsonb, 'no_data_found');
    END IF;
  END IF;

  -- Items: automatic for transfers, the given split otherwise.
  IF v_is_transfer THEN
    PERFORM public.rebuild_transfer_items(v_id, v_amount);
  ELSE
    DELETE FROM public.transaction_items WHERE transaction_id = v_id;
    INSERT INTO public.transaction_items (transaction_id, name, quantity, unit_price, category_id)
    SELECT v_id,
           coalesce(nullif(i->>'name', ''), 'Ítem'),
           1,
           (i->>'unit_price')::numeric,
           nullif(i->>'category_id', '')::uuid
    FROM jsonb_array_elements(v_items) i;
  END IF;

  -- Tags (RLS only allows the caller's own tags).
  IF p_tx ? 'tag_ids' THEN
    DELETE FROM public.transaction_tags WHERE transaction_id = v_id;
    INSERT INTO public.transaction_tags (transaction_id, tag_id)
    SELECT v_id, t::uuid FROM jsonb_array_elements_text(coalesce(p_tx->'tag_ids', '[]'::jsonb)) t;
  END IF;

  PERFORM set_config('ybank.amounts_final', 'off', true);
  RETURN v_id;
END $function$;

CREATE OR REPLACE FUNCTION public.set_account_available(p_account_id uuid, p_available numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_type public.account_type;
  v_limit numeric;
  v_linked uuid;
BEGIN
  SELECT a.type, a.credit_limit, a.linked_card_id INTO v_type, v_limit, v_linked FROM public.accounts a WHERE a.id = p_account_id;
  IF NOT FOUND THEN
    PERFORM public.app_error('ybank.account_not_found', 'Cuenta no encontrada', '{}'::jsonb, 'no_data_found');
  END IF;
  IF v_linked IS NOT NULL OR EXISTS (SELECT 1 FROM public.accounts s WHERE s.linked_card_id = p_account_id) THEN
    PERFORM public.app_error('ybank.dual_card_use_card_balances', 'En una tarjeta bimoneda los saldos se editan juntos', '{}'::jsonb, 'check_violation');
  END IF;
  IF v_type <> 'credit_card' THEN
    PERFORM public.app_error('ybank.available_only_credit_cards', 'Solo las tarjetas de crédito tienen disponible', '{}'::jsonb, 'check_violation');
  END IF;
  IF v_limit IS NULL OR v_limit <= 0 THEN
    PERFORM public.app_error('ybank.credit_limit_required', 'Primero define el límite de crédito', '{}'::jsonb, 'check_violation');
  END IF;
  IF p_available IS NULL THEN
    PERFORM public.app_error('ybank.available_required', 'Escribe el disponible', '{}'::jsonb, 'check_violation');
  END IF;

  RETURN public.set_account_balance(p_account_id, p_available - v_limit);
END $function$;

CREATE OR REPLACE FUNCTION public.set_account_balance(p_account_id uuid, p_target numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_account public.accounts%ROWTYPE;
  v_delta numeric;
  v_id uuid;
BEGIN
  IF p_target IS NULL THEN
    PERFORM public.app_error('ybank.balance_required', 'Escribe el saldo', '{}'::jsonb, 'check_violation');
  END IF;

  -- Lock the row so two concurrent adjustments cannot both compute from the same balance.
  SELECT * INTO v_account FROM public.accounts WHERE id = p_account_id FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.app_error('ybank.account_not_found', 'Cuenta no encontrada', '{}'::jsonb, 'no_data_found');
  END IF;

  v_delta := p_target - v_account.current_balance;
  IF v_delta = 0 THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.transactions
    (user_id, account_id, type, amount, description, date, is_balance_adjustment, payment_method)
  VALUES
    (v_account.user_id, v_account.id,
     CASE WHEN v_delta > 0 THEN 'income' ELSE 'expense' END::public.transaction_type,
     abs(v_delta), 'Ajuste de saldo',
     (now() AT TIME ZONE 'America/Santo_Domingo')::date,
     true, 'other')
  RETURNING id INTO v_id;

  RETURN v_id;
END $function$;

CREATE OR REPLACE FUNCTION public.set_card_balances(p_card_id uuid, p_available numeric, p_debt_secondary numeric DEFAULT NULL::numeric, p_usd_rate numeric DEFAULT NULL::numeric)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_sum record;
  v_rate numeric;
  v_debt2 numeric;
BEGIN
  SELECT * INTO v_sum FROM public.credit_card_summary(p_card_id, p_usd_rate);
  IF v_sum.primary_id IS NULL THEN
    PERFORM public.app_error('ybank.card_not_found', 'Tarjeta no encontrada', '{}'::jsonb, 'no_data_found');
  END IF;
  IF coalesce(v_sum.credit_limit, 0) <= 0 THEN
    PERFORM public.app_error('ybank.credit_limit_required', 'Primero define el límite de crédito', '{}'::jsonb, 'check_violation');
  END IF;

  IF v_sum.secondary_id IS NOT NULL THEN
    IF p_usd_rate IS NULL OR p_usd_rate <= 0 THEN
      PERFORM public.app_error('ybank.dual_card_rate_required', 'Se necesita la tasa para una tarjeta bimoneda', '{}'::jsonb, 'check_violation');
    END IF;
    -- Without a new secondary debt, the current one is kept.
    v_debt2 := coalesce(p_debt_secondary, v_sum.debt_secondary);
    IF p_debt_secondary IS NOT NULL THEN
      PERFORM public.set_account_balance(v_sum.secondary_id, -p_debt_secondary);
    END IF;
    v_rate := CASE WHEN v_sum.currency = 'DOP' THEN p_usd_rate ELSE 1 / p_usd_rate END;
    PERFORM public.set_account_balance(v_sum.primary_id, p_available - v_sum.credit_limit + greatest(0, v_debt2) * v_rate);
  ELSE
    PERFORM public.set_account_balance(v_sum.primary_id, p_available - v_sum.credit_limit);
  END IF;
END $function$;

CREATE OR REPLACE FUNCTION public.validate_card_link()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_primary public.accounts%ROWTYPE;
BEGIN
  IF NEW.linked_card_id IS NOT NULL THEN
    IF NEW.linked_card_id = NEW.id THEN
      PERFORM public.app_error('ybank.card_link_self', 'Una tarjeta no puede enlazarse consigo misma', '{}'::jsonb, 'check_violation');
    END IF;
    SELECT * INTO v_primary FROM public.accounts WHERE id = NEW.linked_card_id;
    IF NOT FOUND OR v_primary.user_id <> NEW.user_id THEN
      PERFORM public.app_error('ybank.primary_card_not_found', 'Tarjeta principal no encontrada', '{}'::jsonb, 'insufficient_privilege');
    END IF;
    IF NEW.type <> 'credit_card' OR v_primary.type <> 'credit_card' THEN
      PERFORM public.app_error('ybank.card_link_credit_only', 'Solo se enlazan tarjetas de crédito', '{}'::jsonb, 'check_violation');
    END IF;
    IF NEW.currency = v_primary.currency THEN
      PERFORM public.app_error('ybank.card_link_same_currency', 'Las tarjetas enlazadas deben ser de monedas distintas', '{}'::jsonb, 'check_violation');
    END IF;
    IF v_primary.linked_card_id IS NOT NULL THEN
      PERFORM public.app_error('ybank.card_link_primary_is_secondary', 'La tarjeta principal no puede ser secundaria de otra', '{}'::jsonb, 'check_violation');
    END IF;
    IF EXISTS (SELECT 1 FROM public.accounts s WHERE s.linked_card_id = NEW.id) THEN
      PERFORM public.app_error('ybank.card_link_primary_to_primary', 'Una tarjeta principal no puede enlazarse a otra', '{}'::jsonb, 'check_violation');
    END IF;
    -- Shared limit: it lives on the primary only.
    NEW.credit_limit := NULL;
  END IF;

  -- Archiving or reactivating the primary carries the secondary with it.
  IF TG_OP = 'UPDATE' AND NEW.is_active IS DISTINCT FROM OLD.is_active THEN
    UPDATE public.accounts SET is_active = NEW.is_active WHERE linked_card_id = NEW.id;
  END IF;
  RETURN NEW;
END $function$;

-- Dead letter keeps its code too.
CREATE OR REPLACE FUNCTION public.ingestion_read_batch(p_qty integer DEFAULT 10, p_vt integer DEFAULT 120, p_max_attempts integer DEFAULT 5)
 RETURNS TABLE(msg_id bigint, email_id uuid, storage_path text, attempt integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  r record;
  v_email uuid;
  v_path text;
  v_status text;
BEGIN
  FOR r IN SELECT * FROM pgmq.read('inbound_emails', p_vt, p_qty) LOOP
    v_email := nullif(r.message->>'email_id', '')::uuid;
    UPDATE public.inbound_emails e SET attempts = r.read_ct
    WHERE e.id = v_email
    RETURNING e.storage_path, e.status INTO v_path, v_status;

    IF NOT FOUND OR v_status <> 'queued' THEN
      PERFORM pgmq.delete('inbound_emails', r.msg_id); -- stale message: already processed
      CONTINUE;
    END IF;
    IF r.read_ct > p_max_attempts THEN
      UPDATE public.inbound_emails e
      SET status = 'failed', reason = 'too many attempts', reason_code = 'too_many_attempts', processed_at = now()
      WHERE e.id = v_email;
      PERFORM pgmq.delete('inbound_emails', r.msg_id);
      CONTINUE;
    END IF;

    msg_id := r.msg_id; email_id := v_email; storage_path := v_path; attempt := r.read_ct;
    RETURN NEXT;
  END LOOP;
END $function$;
