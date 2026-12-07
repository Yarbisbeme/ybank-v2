-- Debit cards: one per account, and the digits a card had stay recognised
-- (docs/propuestas/tarjetas-de-debito.md; owner's decisions of 2026-12-07).
--
-- Phase 1 (20261207100000) let an account hold several debit cards and deleted a card's digits when
-- they changed. The owner decided instead:
--   * A savings or checking account has at most ONE debit card, and it is optional.
--   * When the card expires or is replaced it is the same card: its digits change, and the old ones
--     become history. History is not shown as another card, but matching still uses it, so a late
--     email from the old card still reaches its account (ingest_find_account reads every row here).
--   * The same holds for a credit card, and for any account whose own last four digits change.
--
-- account_digit_aliases keeps meaning "digits this account answers to"; is_current marks the one
-- that is the account's debit card. Learned rows (from the inbox or a statement) stay history until
-- the person says they are the card. No balance is touched.
--
-- No production or staging rows exist in this table yet (counted on 2026-12-07), so nothing is
-- backfilled: every existing row stays history.

ALTER TABLE public.account_digit_aliases
  ADD COLUMN is_current boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX account_digit_aliases_one_current ON public.account_digit_aliases (account_id) WHERE is_current;

ALTER TABLE public.account_digit_aliases DROP CONSTRAINT IF EXISTS account_digit_aliases_source_check;
ALTER TABLE public.account_digit_aliases ADD CONSTRAINT account_digit_aliases_source_check
  CHECK (source = ANY (ARRAY['learned'::text, 'manual'::text, 'statement'::text, 'replaced'::text]));

-- Phase 1 signatures go: the screen that would call them has not been built.
DROP FUNCTION IF EXISTS public.save_account_card(uuid, text, text, text, text);
DROP FUNCTION IF EXISTS public.remove_account_card(uuid, text);

-- Sets the account's debit card. With other digits than the current card's, the current one becomes
-- history (a replacement) and these become the card; digits the account already answers to (learned
-- from an email, or an old card) are promoted instead of added twice. Returns how many pending emails
-- use the digits: they stay in the inbox and are confirmed one by one (owner's decision, 2026-12-01).
CREATE FUNCTION public.save_account_card(
  p_account_id uuid,
  p_last4 text,
  p_network text DEFAULT NULL,
  p_expiry_date text DEFAULT NULL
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
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  IF p_last4 IS NULL OR p_last4 !~ '^\d{4}$' THEN
    PERFORM public.app_error('ybank.last4_required', 'Escribe los 4 últimos dígitos', '{}'::jsonb, 'check_violation');
  END IF;
  -- The row lock serialises two saves of the same account's card.
  SELECT * INTO v_account FROM public.accounts a
  WHERE a.id = p_account_id AND a.user_id = v_user AND a.is_active
  FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.app_error('ybank.account_not_found', 'Cuenta no encontrada', '{}'::jsonb, 'no_data_found');
  END IF;
  -- A credit card is a card itself and cash has no bank: only these accounts carry a debit card.
  IF v_account.type NOT IN ('savings', 'checking') THEN
    PERFORM public.app_error('ybank.debit_card_account_type', 'Solo las cuentas de ahorro o corrientes tienen tarjeta de débito', '{}'::jsonb, 'check_violation');
  END IF;
  IF v_network IS NOT NULL AND v_network NOT IN ('visa', 'mastercard') THEN
    PERFORM public.app_error('ybank.card_network_invalid', 'Red de tarjeta no válida', '{}'::jsonb, 'check_violation');
  END IF;
  IF v_expiry IS NOT NULL AND v_expiry !~ '^(0[1-9]|1[0-2])/[0-9]{2}$' THEN
    PERFORM public.app_error('ybank.card_expiry_invalid', 'Escribe el vencimiento como MM/AA', '{}'::jsonb, 'check_violation');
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

  -- A replacement: the card it had becomes history.
  UPDATE public.account_digit_aliases d SET is_current = false
  WHERE d.account_id = p_account_id AND d.is_current AND d.last4 <> p_last4;

  INSERT INTO public.account_digit_aliases (account_id, user_id, last4, source, network, expiry_date, is_current)
  VALUES (p_account_id, v_user, p_last4, 'manual', v_network, v_expiry, true)
  ON CONFLICT (account_id, last4) DO UPDATE
    SET is_current = true, network = EXCLUDED.network, expiry_date = EXCLUDED.expiry_date;

  RETURN public.ingest_learn_digits(v_user, p_account_id, p_last4, 'manual');
END $$;

-- The account no longer has a debit card. Its digits stay as history, so emails from it still reach
-- the account, and saving the same digits again brings the card back as it was (the screen's
-- "Deshacer"). No balance changes.
CREATE FUNCTION public.remove_account_card(p_account_id uuid)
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
  UPDATE public.account_digit_aliases d SET is_current = false
  WHERE d.account_id = p_account_id AND d.user_id = v_user AND d.is_current;
  IF NOT FOUND THEN
    PERFORM public.app_error('ybank.debit_card_not_found', 'Esta cuenta no tiene tarjeta de débito', '{}'::jsonb, 'no_data_found');
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.save_account_card(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_account_card(uuid, text, text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.remove_account_card(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_account_card(uuid) TO authenticated;

-- An account's own last four digits change when its card is replaced (a credit card, mostly). The old
-- digits become history instead of being forgotten. Trigger, not save_account, so every path that
-- edits the digits keeps them. Skipped when another active account of that currency now answers to
-- those digits (the person moved them): keeping them would make every match ambiguous.
CREATE FUNCTION public.keep_replaced_account_digits()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.last_4_digits ~ '^\d{4}$' AND OLD.last_4_digits IS DISTINCT FROM NEW.last_4_digits
     AND NOT EXISTS (
       SELECT 1 FROM public.accounts a
       WHERE a.user_id = NEW.user_id AND a.is_active AND a.id <> NEW.id AND a.currency = NEW.currency
         AND (a.last_4_digits = OLD.last_4_digits
              OR EXISTS (SELECT 1 FROM public.account_digit_aliases d WHERE d.account_id = a.id AND d.last4 = OLD.last_4_digits))) THEN
    INSERT INTO public.account_digit_aliases (account_id, user_id, last4, source)
    VALUES (NEW.id, NEW.user_id, OLD.last_4_digits, 'replaced')
    ON CONFLICT (account_id, last4) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.keep_replaced_account_digits() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_accounts_keep_replaced_digits
  AFTER UPDATE OF last_4_digits ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.keep_replaced_account_digits();
