-- Debit cards of a savings or checking account (docs/propuestas/tarjetas-de-debito.md, phase 1).
--
-- Each account_digit_aliases row already means "a card of this account, known by its last four
-- digits". It gains only the card's own technical data: network and expiry. Everything else
-- (name, bank, colors, design) is inherited from the account and is not stored here, so changing
-- the account's design changes its cards too.
--
-- Expiry uses the same 'MM/YY' text as accounts.expiry_date: the editor and YCard already read that
-- format, and an account's old expiry can be offered as its first card's initial value. Never the
-- full card number nor the CVV.
--
-- Cards change no balance: movements belong to the account. Matching (ingest_find_account) still
-- looks only at the digits and is not touched.

ALTER TABLE public.account_digit_aliases
  ADD COLUMN network text CHECK (network IS NULL OR network IN ('visa', 'mastercard')),
  ADD COLUMN expiry_date text CHECK (expiry_date IS NULL OR expiry_date ~ '^(0[1-9]|1[0-2])/[0-9]{2}$');

-- Adds a debit card to the account, or edits one (p_previous_last4 = the digits it had). Returns how
-- many pending emails use the card's digits, like add_account_digits: they stay in the inbox, now
-- suggesting this account, and are confirmed one by one (owner's decision, 2026-12-01).
CREATE FUNCTION public.save_account_card(
  p_account_id uuid,
  p_last4 text,
  p_network text DEFAULT NULL,
  p_expiry_date text DEFAULT NULL,
  p_previous_last4 text DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_account public.accounts%ROWTYPE;
  v_network text := nullif(btrim(lower(p_network)), '');
  v_expiry text := nullif(btrim(p_expiry_date), '');
  v_source text := 'manual';
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  IF p_last4 IS NULL OR p_last4 !~ '^\d{4}$' THEN
    PERFORM public.app_error('ybank.last4_required', 'Escribe los 4 últimos dígitos', '{}'::jsonb, 'check_violation');
  END IF;
  SELECT * INTO v_account FROM public.accounts a
  WHERE a.id = p_account_id AND a.user_id = v_user AND a.is_active
  FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.app_error('ybank.account_not_found', 'Cuenta no encontrada', '{}'::jsonb, 'no_data_found');
  END IF;
  -- A credit card is a card itself and cash has no bank: only these accounts carry debit cards.
  IF v_account.type NOT IN ('savings', 'checking') THEN
    PERFORM public.app_error('ybank.debit_card_account_type', 'Solo las cuentas de ahorro o corrientes tienen tarjeta de débito', '{}'::jsonb, 'check_violation');
  END IF;
  IF v_network IS NOT NULL AND v_network NOT IN ('visa', 'mastercard') THEN
    PERFORM public.app_error('ybank.card_network_invalid', 'Red de tarjeta no válida', '{}'::jsonb, 'check_violation');
  END IF;
  IF v_expiry IS NOT NULL AND v_expiry !~ '^(0[1-9]|1[0-2])/[0-9]{2}$' THEN
    PERFORM public.app_error('ybank.card_expiry_invalid', 'Escribe el vencimiento como MM/AA', '{}'::jsonb, 'check_violation');
  END IF;

  IF p_previous_last4 IS NOT NULL THEN
    -- Editing: the card must still be there; deleting it keeps the row's origin when the digits stay.
    DELETE FROM public.account_digit_aliases d
    WHERE d.account_id = p_account_id AND d.last4 = p_previous_last4
    RETURNING CASE WHEN p_previous_last4 = p_last4 THEN d.source ELSE 'manual' END INTO v_source;
    IF NOT FOUND THEN
      PERFORM public.app_error('ybank.card_not_found', 'Esa tarjeta ya no existe', '{}'::jsonb, 'no_data_found');
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM public.account_digit_aliases d WHERE d.account_id = p_account_id AND d.last4 = p_last4) THEN
    PERFORM public.app_error('ybank.card_already_added', format('Esta cuenta ya tiene la tarjeta terminada en %s', p_last4),
      jsonb_build_object('last4', p_last4), 'unique_violation');
  END IF;
  -- Same rule as learned digits: in one currency, digits must lead to a single account.
  IF EXISTS (
    SELECT 1 FROM public.accounts a
    WHERE a.user_id = v_user AND a.is_active AND a.id <> p_account_id AND a.currency = v_account.currency
      AND (a.last_4_digits = p_last4
           OR EXISTS (SELECT 1 FROM public.account_digit_aliases d WHERE d.account_id = a.id AND d.last4 = p_last4))) THEN
    PERFORM public.app_error('ybank.account_digits_taken', format('Otra cuenta en esa moneda ya termina en %s', p_last4),
      jsonb_build_object('last4', p_last4), 'unique_violation');
  END IF;

  INSERT INTO public.account_digit_aliases (account_id, user_id, last4, source, network, expiry_date)
  VALUES (p_account_id, v_user, p_last4, v_source, v_network, v_expiry);

  -- Counts the pending emails with these digits; they are not reprocessed.
  RETURN public.ingest_learn_digits(v_user, p_account_id, p_last4, v_source);
END $$;

-- Removes a debit card. Its movements stay on the account, so no balance changes.
CREATE FUNCTION public.remove_account_card(p_account_id uuid, p_last4 text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  DELETE FROM public.account_digit_aliases d
  WHERE d.account_id = p_account_id AND d.last4 = p_last4 AND d.user_id = v_user;
  IF NOT FOUND THEN
    PERFORM public.app_error('ybank.card_not_found', 'Esa tarjeta ya no existe', '{}'::jsonb, 'no_data_found');
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.save_account_card(uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_account_card(uuid, text, text, text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.remove_account_card(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_account_card(uuid, text) TO authenticated;
