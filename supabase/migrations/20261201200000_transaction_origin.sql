-- Origin of each movement (doc 06 §5.8): who created it.
--   manual          the user typed it (the app, save_transaction)
--   email_auto      the ingestion pipeline recorded it from a bank email on its own
--   email_reviewed  it came from a bank email and the user confirmed it in the inbox
--   adjustment      a balance adjustment (set_account_balance)
-- It is set once, when the movement is created; editing it later does not change it. A movement
-- the user typed and a bank email later paired with stays 'manual' (the email links to it).

ALTER TABLE public.transactions
  ADD COLUMN origin text NOT NULL DEFAULT 'manual'
  CHECK (origin IN ('manual', 'email_auto', 'email_reviewed', 'adjustment'));
COMMENT ON COLUMN public.transactions.origin IS
  'Who created the movement: manual, email_auto, email_reviewed or adjustment (doc 06 §5.8).';

-- Existing rows. An UPDATE on transactions fires the balance trigger, which undoes and re-applies
-- every amount and re-classifies transfers (the 2026-11-28 incident came from that on legacy rows).
-- Origin is not money, so the backfill runs with that trigger and updated_at's switched off; the
-- ALTERs and the UPDATEs share this migration's transaction.
ALTER TABLE public.transactions DISABLE TRIGGER trg_transactions_balance_before;
ALTER TABLE public.transactions DISABLE TRIGGER trg_transactions_set_updated_at;

UPDATE public.transactions SET origin = 'adjustment' WHERE is_balance_adjustment;

-- Movements created from an email. Whether the user confirmed them was not stored: an email
-- resolved more than 10 minutes after it arrived went through the inbox (the pipeline records
-- within a minute or two). Only staging has such rows when this is written (production: none).
-- Emails paired with a movement the user had typed did not create it: those stay 'manual'.
UPDATE public.transactions t
SET origin = CASE WHEN e.processed_at - e.received_at > interval '10 minutes' THEN 'email_reviewed' ELSE 'email_auto' END
FROM public.inbound_emails e
WHERE e.transaction_id = t.id
  AND NOT t.is_balance_adjustment
  AND e.reason_code IS DISTINCT FROM 'paired_with_existing_movement';

ALTER TABLE public.transactions ENABLE TRIGGER trg_transactions_balance_before;
ALTER TABLE public.transactions ENABLE TRIGGER trg_transactions_set_updated_at;

-- Origin is history, not a field to edit: an UPDATE keeps it (a user could otherwise relabel their
-- own typed movement as coming from the bank). A future backfill disables this trigger like above.
CREATE FUNCTION public.keep_transaction_origin()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.origin := OLD.origin;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_transactions_keep_origin
  BEFORE UPDATE OF origin ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.keep_transaction_origin();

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
  v_src_institution uuid;
  v_dst_currency text;
  v_kind text;
  v_tax_rate numeric;
  v_final_amount numeric;
  v_items jsonb := coalesce(p_tx->'items', '[]'::jsonb);
  v_items_total numeric;
  v_user uuid := auth.uid();
  -- Who creates the movement (doc 06 §5.8): only the ingestion functions set ybank.origin, inside
  -- their own transaction; a request from the app cannot set it, so it is 'manual'.
  v_origin text := coalesce(nullif(current_setting('ybank.origin', true), ''), 'manual');
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  IF v_type IS NULL OR v_account IS NULL THEN
    PERFORM public.app_error('ybank.type_and_account_required', 'Falta el tipo o la cuenta del movimiento', '{}'::jsonb, 'check_violation');
  END IF;
  -- A transfer may give only what arrives (target_amount); the amount that leaves is derived below.
  IF (v_amount IS NULL AND (v_target IS NULL OR v_dest IS NULL)) OR v_amount <= 0 THEN
    PERFORM public.app_error('ybank.amount_must_be_positive', 'El monto debe ser mayor que 0', '{}'::jsonb, 'check_violation');
  END IF;

  v_is_transfer := v_type IN ('transfer', 'payment');

  -- RLS: the caller only sees their own accounts.
  SELECT a.currency::text, a.institution_id INTO v_src_currency, v_src_institution FROM public.accounts a WHERE a.id = v_account;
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
      v_amount := coalesce(v_amount, v_target);
      v_target := v_amount;
      v_rate_fx := NULL;
    ELSIF v_amount IS NULL OR v_target IS NULL THEN
      -- One side is missing: the rate on the receipt wins, else the bank's rate today (it buys
      -- the user's dollars when they leave a USD account, sells them otherwise). Both sides are
      -- rounded to the cent like the bank does.
      v_rate_fx := coalesce(v_rate_fx, public.bank_rate(v_src_institution, CASE WHEN v_src_currency = 'USD' THEN 'buy' ELSE 'sell' END));
      IF v_rate_fx IS NULL OR v_rate_fx <= 0 THEN
        PERFORM public.app_error('ybank.exchange_rate_unavailable', 'No hay tasa de cambio: escribe la del comprobante', '{}'::jsonb, 'check_violation');
      END IF;
      IF v_target IS NULL THEN
        v_target := round(CASE WHEN v_src_currency = 'USD' THEN v_amount * v_rate_fx ELSE v_amount / v_rate_fx END, 2);
      ELSE
        v_amount := round(CASE WHEN v_src_currency = 'USD' THEN v_target / v_rate_fx ELSE v_target * v_rate_fx END, 2);
      END IF;
    END IF;
    IF v_amount <= 0 THEN
      PERFORM public.app_error('ybank.amount_must_be_positive', 'El monto debe ser mayor que 0', '{}'::jsonb, 'check_violation');
    END IF;
    IF v_target <= 0 THEN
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
       exchange_rate, description, date, payment_method, status, origin)
    VALUES
      (v_user, v_account, v_dest, v_category, v_type, v_final_amount, v_target,
       v_rate_fx, v_description, v_date, coalesce(v_payment, 'cash'), 'posted', v_origin)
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
    (user_id, account_id, type, amount, description, date, is_balance_adjustment, payment_method, origin)
  VALUES
    (v_account.user_id, v_account.id,
     CASE WHEN v_delta > 0 THEN 'income' ELSE 'expense' END::public.transaction_type,
     abs(v_delta), 'Ajuste de saldo',
     (now() AT TIME ZONE 'America/Santo_Domingo')::date,
     true, 'other', 'adjustment')
  RETURNING id INTO v_id;

  RETURN v_id;
END $function$;

CREATE OR REPLACE FUNCTION public.confirm_inbound_email(p_email_id uuid, p_tx jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_id uuid;
BEGIN
  PERFORM set_config('ybank.origin', 'email_reviewed', true);
  v_id := public.save_transaction(p_tx - 'id'); -- always a new movement
  PERFORM set_config('ybank.origin', '', true);
  PERFORM public.resolve_inbound_email(p_email_id, 'recorded', v_id);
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
