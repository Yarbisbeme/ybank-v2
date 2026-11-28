-- T1 (docs/arquitectura/09): dual-currency credit cards with a shared limit.
--
-- A Dominican credit card is one card with two balances (DOP and USD) and, for the owner's card,
-- one shared limit in pesos. The engine keeps one currency per account (balances, tax, metrics,
-- adjustments), so a dual-currency card is two credit_card accounts linked together:
--   * the PRIMARY (usually DOP) holds the shared credit_limit;
--   * the SECONDARY (the other currency) points to it with linked_card_id and has no limit.
-- The app shows one card. Available for purchases = limit - DOP debt - USD debt x rate; credit in
-- favour (a positive balance) is reported apart and never counted as spendable.

ALTER TABLE public.accounts
  ADD COLUMN linked_card_id uuid REFERENCES public.accounts (id) ON DELETE SET NULL;

COMMENT ON COLUMN public.accounts.linked_card_id IS
  'Dual-currency card: the secondary-currency account points to the primary, which holds the shared limit.';

CREATE UNIQUE INDEX accounts_one_secondary_per_currency
  ON public.accounts (linked_card_id, currency) WHERE linked_card_id IS NOT NULL;

-- ---------------------------------------------------------------- link rules
CREATE FUNCTION public.validate_card_link() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_primary public.accounts%ROWTYPE;
BEGIN
  IF NEW.linked_card_id IS NOT NULL THEN
    IF NEW.linked_card_id = NEW.id THEN
      RAISE EXCEPTION 'Una tarjeta no puede enlazarse consigo misma' USING ERRCODE = 'check_violation';
    END IF;
    SELECT * INTO v_primary FROM public.accounts WHERE id = NEW.linked_card_id;
    IF NOT FOUND OR v_primary.user_id <> NEW.user_id THEN
      RAISE EXCEPTION 'Tarjeta principal no encontrada' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.type <> 'credit_card' OR v_primary.type <> 'credit_card' THEN
      RAISE EXCEPTION 'Solo se enlazan tarjetas de crédito' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.currency = v_primary.currency THEN
      RAISE EXCEPTION 'Las tarjetas enlazadas deben ser de monedas distintas' USING ERRCODE = 'check_violation';
    END IF;
    IF v_primary.linked_card_id IS NOT NULL THEN
      RAISE EXCEPTION 'La tarjeta principal no puede ser secundaria de otra' USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM public.accounts s WHERE s.linked_card_id = NEW.id) THEN
      RAISE EXCEPTION 'Una tarjeta principal no puede enlazarse a otra' USING ERRCODE = 'check_violation';
    END IF;
    -- Shared limit: it lives on the primary only.
    NEW.credit_limit := NULL;
  END IF;

  -- Archiving or reactivating the primary carries the secondary with it.
  IF TG_OP = 'UPDATE' AND NEW.is_active IS DISTINCT FROM OLD.is_active THEN
    UPDATE public.accounts SET is_active = NEW.is_active WHERE linked_card_id = NEW.id;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_accounts_card_link
  BEFORE INSERT OR UPDATE OF linked_card_id, type, currency, credit_limit, is_active ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.validate_card_link();

-- ---------------------------------------------------------------- summary
-- One card (pass either account of the pair). Amounts are positive; p_usd_rate is DOP per USD
-- (the app's rate; the bank applies its own, so "available" is approximate).
CREATE FUNCTION public.credit_card_summary(p_card_id uuid, p_usd_rate numeric DEFAULT NULL)
RETURNS TABLE (
  primary_id     uuid,
  secondary_id   uuid,
  currency       text,      -- currency of the primary (the limit's currency)
  credit_limit   numeric,
  debt_primary   numeric,   -- owed in the primary currency
  debt_secondary numeric,   -- owed in the secondary currency (0 when single-currency)
  favor_primary  numeric,   -- credit in favour, never counted as available
  favor_secondary numeric,
  available      numeric,   -- in the primary currency; NULL without a limit
  used_percent   numeric
)
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  WITH pick AS (
    SELECT coalesce(a.linked_card_id, a.id) AS pid FROM public.accounts a WHERE a.id = p_card_id
  ),
  p AS (SELECT a.* FROM public.accounts a JOIN pick ON a.id = pick.pid),
  s AS (SELECT a.* FROM public.accounts a JOIN pick ON a.linked_card_id = pick.pid),
  -- Secondary amounts converted to the primary currency.
  rate AS (
    SELECT CASE
      WHEN NOT EXISTS (SELECT 1 FROM s) THEN 0
      WHEN (SELECT currency FROM p) = 'DOP' AND (SELECT currency FROM s) = 'USD' THEN coalesce(p_usd_rate, 0)
      WHEN (SELECT currency FROM p) = 'USD' AND (SELECT currency FROM s) = 'DOP' AND coalesce(p_usd_rate, 0) > 0 THEN 1 / p_usd_rate
      ELSE 0 END AS r
  )
  SELECT
    p.id,
    (SELECT id FROM s),
    p.currency::text,
    p.credit_limit,
    greatest(0, -p.current_balance),
    coalesce((SELECT greatest(0, -current_balance) FROM s), 0),
    greatest(0, p.current_balance),
    coalesce((SELECT greatest(0, current_balance) FROM s), 0),
    CASE WHEN coalesce(p.credit_limit, 0) > 0 THEN
      p.credit_limit - greatest(0, -p.current_balance)
        - coalesce((SELECT greatest(0, -current_balance) FROM s), 0) * (SELECT r FROM rate)
    END,
    CASE WHEN coalesce(p.credit_limit, 0) > 0 THEN round(100 * (
      greatest(0, -p.current_balance) + coalesce((SELECT greatest(0, -current_balance) FROM s), 0) * (SELECT r FROM rate)
    ) / p.credit_limit, 1) END
  FROM p
$$;

-- ---------------------------------------------------------------- link two existing cards
CREATE FUNCTION public.link_credit_cards(p_primary uuid, p_secondary uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.accounts WHERE id = p_primary) THEN
    RAISE EXCEPTION 'Tarjeta principal no encontrada' USING ERRCODE = 'no_data_found';
  END IF;
  UPDATE public.accounts SET linked_card_id = p_primary WHERE id = p_secondary;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tarjeta secundaria no encontrada' USING ERRCODE = 'no_data_found';
  END IF;
END $$;

-- ---------------------------------------------------------------- edit a card by what the bank shows
-- p_available: available for purchases in the primary currency (what the bank shows).
-- p_debt_secondary: owed in the secondary currency (dual cards only).
-- The primary's balance is derived: available = limit - debt_primary - debt_secondary x rate.
-- Each change is recorded as an "Ajuste de saldo" (set_account_balance).
CREATE FUNCTION public.set_card_balances(p_card_id uuid, p_available numeric, p_debt_secondary numeric DEFAULT NULL, p_usd_rate numeric DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_sum record;
  v_rate numeric;
  v_debt2 numeric;
BEGIN
  SELECT * INTO v_sum FROM public.credit_card_summary(p_card_id, p_usd_rate);
  IF v_sum.primary_id IS NULL THEN
    RAISE EXCEPTION 'Tarjeta no encontrada' USING ERRCODE = 'no_data_found';
  END IF;
  IF coalesce(v_sum.credit_limit, 0) <= 0 THEN
    RAISE EXCEPTION 'Set the credit limit first' USING ERRCODE = 'check_violation';
  END IF;

  IF v_sum.secondary_id IS NOT NULL THEN
    IF p_usd_rate IS NULL OR p_usd_rate <= 0 THEN
      RAISE EXCEPTION 'Se necesita la tasa para una tarjeta bimoneda' USING ERRCODE = 'check_violation';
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
END $$;

-- ---------------------------------------------------------------- create (single or dual)
-- p (jsonb): name, institution_id, currency (primary), credit_limit, available (in the primary
-- currency, what the bank shows), last_4_digits, network, cutoff_day, payoff_day,
-- dual (bool), debt_secondary (owed in the other currency), usd_rate.
-- Returns the primary id. Opening balances are not spending (initial_balance, as today).
CREATE FUNCTION public.create_credit_card(p jsonb)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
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
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF btrim(coalesce(p->>'name', '')) = '' THEN
    RAISE EXCEPTION 'El nombre es requerido' USING ERRCODE = 'check_violation';
  END IF;
  IF v_limit IS NULL OR v_limit <= 0 THEN
    RAISE EXCEPTION 'El límite de crédito es obligatorio para tarjetas de crédito' USING ERRCODE = 'check_violation';
  END IF;
  IF v_dual AND (v_rate IS NULL OR v_rate <= 0) THEN
    RAISE EXCEPTION 'Se necesita la tasa para una tarjeta bimoneda' USING ERRCODE = 'check_violation';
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
END $$;

REVOKE ALL ON FUNCTION public.credit_card_summary(uuid, numeric) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.link_credit_cards(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_card_balances(uuid, numeric, numeric, numeric) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_credit_card(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.credit_card_summary(uuid, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.link_credit_cards(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_card_balances(uuid, numeric, numeric, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_credit_card(jsonb) TO authenticated;

-- ---------------------------------------------------------------- single-balance edit stays single
-- set_account_available() knows nothing about a second currency: on a dual card it would compute
-- the wrong debt, so it refuses and points to set_card_balances().
CREATE OR REPLACE FUNCTION public.set_account_available(p_account_id uuid, p_available numeric)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_type public.account_type;
  v_limit numeric;
  v_linked uuid;
BEGIN
  SELECT a.type, a.credit_limit, a.linked_card_id INTO v_type, v_limit, v_linked FROM public.accounts a WHERE a.id = p_account_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF v_linked IS NOT NULL OR EXISTS (SELECT 1 FROM public.accounts s WHERE s.linked_card_id = p_account_id) THEN
    RAISE EXCEPTION 'Dual-currency card: use set_card_balances()' USING ERRCODE = 'check_violation';
  END IF;
  IF v_type <> 'credit_card' THEN
    RAISE EXCEPTION 'Only credit cards have an available balance' USING ERRCODE = 'check_violation';
  END IF;
  IF v_limit IS NULL OR v_limit <= 0 THEN
    RAISE EXCEPTION 'Set the credit limit first' USING ERRCODE = 'check_violation';
  END IF;
  IF p_available IS NULL THEN
    RAISE EXCEPTION 'Available balance is required' USING ERRCODE = 'check_violation';
  END IF;

  RETURN public.set_account_balance(p_account_id, p_available - v_limit);
END $$;
