-- Phase 2.3d: saving and deleting a movement is one atomic call in the database.
--
-- Before, the app wrote a movement in 3-4 separate requests (row, tags, items) and:
--   * B2: editing a transfer deleted ALL its items, including the automatic "Monto Transferido"
--     and "Comisión DGII", and nothing rebuilt them (the trigger that creates them only runs on
--     INSERT); the tax was not recomputed either (the trigger only computes it on INSERT).
--   * A failure halfway left a half-saved movement.
--
-- save_transaction() does everything in one transaction: classifies the transfer, computes the
-- tax from tax_rules, writes the row, rebuilds the automatic items (also on edit), replaces the
-- split items and the tags. delete_transaction() deletes in one statement (items and tags
-- cascade). Balances are still maintained by the triggers (undo OLD, apply NEW).
--
-- When a row comes from save_transaction() its amounts are final: the balance trigger must not
-- add the tax again and the items trigger must not create items. The function marks that with
-- a transaction-local setting (ybank.amounts_final). Rows written any other way (future email
-- ingestion, tests) keep the previous behaviour.

-- ---------------------------------------------------------------- automatic transfer items
-- Items are in the source account's currency: "Monto Transferido" = what was sent before tax,
-- plus "Comisión DGII (x%)" when a rule applied.
CREATE FUNCTION public.rebuild_transfer_items(p_tx_id uuid, p_clean_amount numeric)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_tx public.transactions%ROWTYPE;
  v_rule_id uuid;
  v_rate numeric;
  v_dgii_category_id uuid;
BEGIN
  SELECT * INTO v_tx FROM public.transactions WHERE id = p_tx_id;
  DELETE FROM public.transaction_items WHERE transaction_id = p_tx_id;
  IF v_tx.type NOT IN ('transfer', 'payment') THEN
    RETURN;
  END IF;

  SELECT t.rule_id, t.rate INTO v_rule_id, v_rate FROM public.transfer_tax_rule(v_tx.date, v_tx.transfer_kind) t;

  INSERT INTO public.transaction_items (transaction_id, name, quantity, unit_price, category_id)
  VALUES (p_tx_id, 'Monto Transferido', 1, p_clean_amount, NULL);

  IF v_rule_id IS NOT NULL AND v_tx.amount > p_clean_amount THEN
    SELECT id INTO v_dgii_category_id FROM public.categories WHERE name = 'Impuestos / DGII' LIMIT 1;
    INSERT INTO public.transaction_items (transaction_id, name, quantity, unit_price, category_id, tax_rule_id)
    VALUES (p_tx_id, format('Comisión DGII (%s%%)', to_char(v_rate * 100, 'FM0.00')), 1,
            v_tx.amount - p_clean_amount, v_dgii_category_id, v_rule_id);
  END IF;
END $$;

-- ---------------------------------------------------------------- triggers honour final amounts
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
    v_old_dest_amount := COALESCE(OLD.target_amount, OLD.amount / 1.0015);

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
    NEW.transfer_kind := public.classify_transfer(NEW.type, NEW.description, NEW.transfer_to_account_id);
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
        UPDATE public.accounts SET current_balance = current_balance + NEW.target_amount WHERE id = NEW.transfer_to_account_id;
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

CREATE OR REPLACE FUNCTION public.handle_transaction_after_insert() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
DECLARE
  v_rate numeric;
  v_clean_amount numeric;
BEGIN
  -- save_transaction() builds the items itself.
  IF coalesce(current_setting('ybank.amounts_final', true), '') = 'on' OR NEW.type NOT IN ('transfer', 'payment') THEN
    RETURN NEW;
  END IF;

  SELECT t.rate INTO v_rate FROM public.transfer_tax_rule(NEW.date, NEW.transfer_kind) t;
  -- target_amount is only in the source currency for same-currency transfers. Otherwise the
  -- pre-tax amount is recovered exactly: amount = x + round(x * rate, 2), x in cents.
  IF v_rate IS NULL THEN
    v_clean_amount := NEW.amount;
  ELSIF NEW.exchange_rate IS NULL THEN
    v_clean_amount := NEW.target_amount;
  ELSE
    v_clean_amount := round(NEW.amount / (1 + v_rate), 2);
  END IF;

  PERFORM public.rebuild_transfer_items(NEW.id, v_clean_amount);
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------- save
-- p_tx (jsonb):
--   id                      uuid, omit to create
--   type                    income | expense | transfer | payment
--   account_id              uuid
--   transfer_to_account_id  uuid, transfers/payments only (NULL = third party)
--   amount                  > 0; for transfers/payments what was sent BEFORE tax
--   target_amount           required when the two accounts use different currencies
--   exchange_rate           informative, cross-currency only
--   category_id, description, date (YYYY-MM-DD), payment_method
--   tag_ids                 uuid[]  (replaces the movement's tags)
--   items                   [{name, unit_price, category_id}] income/expense split, one line
--                           amount each; must add up to amount; replaces previous split items
-- Returns the movement id.
CREATE FUNCTION public.save_transaction(p_tx jsonb)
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

    v_kind := public.classify_transfer(v_type, v_description, v_dest);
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

-- ---------------------------------------------------------------- delete
-- One statement: items and tags cascade, the balance trigger reverts the balances.
CREATE FUNCTION public.delete_transaction(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.transactions WHERE id = p_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Movimiento no encontrado' USING ERRCODE = 'no_data_found';
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.save_transaction(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delete_transaction(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rebuild_transfer_items(uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_transaction(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_transaction(uuid) TO authenticated;
-- rebuild_transfer_items runs inside the triggers and save_transaction (as the caller).
GRANT EXECUTE ON FUNCTION public.rebuild_transfer_items(uuid, numeric) TO authenticated;
