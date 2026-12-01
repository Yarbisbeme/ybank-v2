-- Idempotent creates from the app (doc 01 §A.3; audit row O1, 2026-12-01).
--
-- Offline, the app queues a new movement and sends it when the connection returns. If the first
-- attempt reached the server but its answer was lost, the retry created a second movement (or,
-- sending the generated id as 'id', failed with "Movimiento no encontrado"). save_transaction now
-- takes an optional 'client_id': create with this id, and a retry with the same id returns the
-- existing movement untouched. 'id' keeps meaning "edit". Additive: existing clients do not send
-- client_id and behave as before.

CREATE OR REPLACE FUNCTION public.save_transaction(p_tx jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_id uuid := nullif(p_tx->>'id', '')::uuid;
  -- A new movement whose id the app generated (doc 01 §A.3): retrying it is safe.
  v_client uuid := CASE WHEN p_tx->>'client_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                         THEN (p_tx->>'client_id')::uuid END;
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
  -- 'id' edits a movement; 'client_id' creates one with the app's id. An offline save may reach
  -- the server twice (the answer was lost, the app retries): if the caller already has that
  -- movement, this is the retry and it is returned untouched, with no second movement and no
  -- balance change. RLS hides other people's movements, so their id falls through to the
  -- INSERT below and is refused there.
  IF nullif(p_tx->>'client_id', '') IS NOT NULL THEN
    IF v_client IS NULL THEN
      PERFORM public.app_error('ybank.invalid_client_id', 'El identificador del movimiento no es válido', '{}'::jsonb, 'invalid_parameter_value');
    END IF;
    IF v_id IS NOT NULL THEN
      PERFORM public.app_error('ybank.client_id_with_id', 'Un movimiento nuevo no puede editar otro', '{}'::jsonb, 'invalid_parameter_value');
    END IF;
    IF EXISTS (SELECT 1 FROM public.transactions t WHERE t.id = v_client) THEN
      RETURN v_client;
    END IF;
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
      (id, user_id, account_id, transfer_to_account_id, category_id, type, amount, target_amount,
       exchange_rate, description, date, payment_method, status, origin)
    VALUES
      (coalesce(v_client, gen_random_uuid()), v_user, v_account, v_dest, v_category, v_type, v_final_amount, v_target,
       v_rate_fx, v_description, v_date, coalesce(v_payment, 'cash'), 'posted', v_origin)
    ON CONFLICT (id) DO NOTHING
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN
      -- The id exists: the caller's own retry that won a race (return it), or someone else's.
      IF EXISTS (SELECT 1 FROM public.transactions t WHERE t.id = v_client) THEN
        PERFORM set_config('ybank.amounts_final', 'off', true);
        RETURN v_client;
      END IF;
      PERFORM public.app_error('ybank.client_id_taken', 'Ese identificador ya está en uso', '{}'::jsonb, 'unique_violation');
    END IF;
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
