-- T3 (docs/arquitectura/09): paying a card in cash at a branch is not taxed.
--
-- The DGII cheque/transfer tax applies to debits from bank accounts (transfers, cheques, automatic
-- debits; DGII Guía 21 lists "débito a cuenta para pago de tarjeta de crédito"). Paying or
-- depositing cash at a branch debits no account, so it is exempt (owner's decision, doc 09 §8).
-- Until now the app taxed any card payment, whatever the source.
--
-- The classification now looks at the SOURCE account too: a transfer or payment that leaves a
-- cash account is 'cash_deposit', exempt in tax_rule_exemptions. Callers (balance trigger,
-- save_transaction) pass the source; the old 3-argument classifier is dropped.

ALTER TABLE public.transactions DROP CONSTRAINT transactions_transfer_kind_check;
ALTER TABLE public.transactions ADD CONSTRAINT transactions_transfer_kind_check
  CHECK (transfer_kind IN ('own_accounts', 'third_party', 'own_credit_card_payment', 'external_wallet', 'cash_deposit'));

INSERT INTO public.tax_rule_exemptions (code, transfer_kind, legal_ref) VALUES
  ('DO_CHEQUES_TRANSFERS', 'cash_deposit', 'DGII Guía 21: grava el débito a cuenta; un pago o depósito en efectivo no debita ninguna cuenta');

CREATE FUNCTION public.classify_transfer(p_type public.transaction_type, p_description text, p_source uuid, p_destination uuid)
RETURNS text
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_type NOT IN ('transfer', 'payment') THEN NULL
    -- Cash paid at a branch (or deposited): no bank account is debited.
    WHEN (SELECT a.type FROM public.accounts a WHERE a.id = p_source) = 'cash' THEN 'cash_deposit'
    WHEN coalesce(p_description, '') ILIKE '%PayPal%' THEN 'external_wallet'
    WHEN p_type = 'payment' THEN 'own_credit_card_payment'
    WHEN p_destination IS NULL THEN 'third_party'
    WHEN (SELECT a.type FROM public.accounts a WHERE a.id = p_destination) = 'credit_card' THEN 'own_credit_card_payment'
    ELSE 'own_accounts'
  END
$$;

-- ---------------------------------------------------------------- callers pass the source
CREATE OR REPLACE FUNCTION public.handle_transaction_before_changes() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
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
      RAISE EXCEPTION 'Cross-currency transfer requires target_amount (exchange_rate = %)', NEW.exchange_rate
        USING ERRCODE = 'check_violation';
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
$$;


CREATE OR REPLACE FUNCTION public.save_transaction(p_tx jsonb)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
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
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF v_type IS NULL OR v_account IS NULL THEN
    RAISE EXCEPTION 'type and account_id are required' USING ERRCODE = 'check_violation';
  END IF;
  IF v_amount IS NULL OR v_amount <= 0 THEN
    RAISE EXCEPTION 'El monto debe ser mayor que 0' USING ERRCODE = 'check_violation';
  END IF;

  v_is_transfer := v_type IN ('transfer', 'payment');

  -- RLS: the caller only sees their own accounts.
  SELECT a.currency::text INTO v_src_currency FROM public.accounts a WHERE a.id = v_account;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cuenta no encontrada' USING ERRCODE = 'no_data_found';
  END IF;

  IF v_is_transfer THEN
    v_category := NULL;
    IF v_dest IS NOT NULL THEN
      IF v_dest = v_account THEN
        RAISE EXCEPTION 'La cuenta destino debe ser distinta de la de origen' USING ERRCODE = 'check_violation';
      END IF;
      SELECT a.currency::text INTO v_dst_currency FROM public.accounts a WHERE a.id = v_dest;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Cuenta destino no encontrada' USING ERRCODE = 'no_data_found';
      END IF;
    END IF;

    IF v_dst_currency IS NULL OR v_dst_currency = v_src_currency THEN
      v_target := v_amount;
      v_rate_fx := NULL;
    ELSIF v_target IS NULL OR v_target <= 0 THEN
      RAISE EXCEPTION 'Una transferencia entre monedas necesita el monto de destino' USING ERRCODE = 'check_violation';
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
        RAISE EXCEPTION 'La suma del desglose (%) no coincide con el monto (%)', v_items_total, v_amount
          USING ERRCODE = 'check_violation';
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
      RAISE EXCEPTION 'Movimiento no encontrado' USING ERRCODE = 'no_data_found';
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
END $$;


DROP FUNCTION public.classify_transfer(public.transaction_type, text, uuid);
