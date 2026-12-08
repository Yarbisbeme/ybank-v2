-- Money is stored in cents (staging, 2026-12-07).
--
-- Converting a dual card's dollar debt to pesos multiplied two 2-decimal numbers and kept all
-- four decimals: "Ajuste de saldo" rows of 29.4864 and 61.3804, and card balances that no bank
-- statement can match. The product came from two places:
--   * set_card_balances (edit a dual card with what the bank shows) passed it to
--     set_account_balance, which stored whatever it received;
--   * create_credit_card stored it as the new card's opening balance.
-- A card whose own currency is USD divided by the rate, with any number of decimals.
--
-- set_account_balance now rounds the balance it is asked for to the cent, so every caller
-- (set_card_balances, set_account_available, the app) records whole cents, and an account that
-- already has fractions of a cent gets them cleared by its next adjustment. create_credit_card
-- rounds the opening balances it computes. Rows already stored are left as they are: changing a
-- movement's amount moves balances, which needs the owner's go-ahead per environment.

CREATE OR REPLACE FUNCTION public.set_account_balance(p_account_id uuid, p_target numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_account public.accounts%ROWTYPE;
  -- Rounded only when it has fractions of a cent, so 50 stays 50 (not 50.00) for every caller.
  v_target numeric := CASE WHEN p_target <> round(p_target, 2) THEN round(p_target, 2) ELSE p_target END;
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

  v_delta := v_target - v_account.current_balance;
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
  IF v_dual AND v_rate IS NULL THEN
    v_rate := public.bank_rate(nullif(p->>'institution_id', '')::uuid, 'sell');
  END IF;
  IF v_dual AND (v_rate IS NULL OR v_rate <= 0) THEN
    PERFORM public.app_error('ybank.dual_card_rate_required', 'Se necesita la tasa para una tarjeta bimoneda', '{}'::jsonb, 'check_violation');
  END IF;

  v_other := CASE WHEN v_currency = 'DOP' THEN 'USD' ELSE 'DOP' END;
  v_conv := CASE WHEN NOT v_dual THEN 0 WHEN v_currency = 'DOP' THEN v_rate ELSE 1 / v_rate END;
  -- The dollar debt in pesos (or the reverse) has as many decimals as the rate: round to the cent.
  v_primary_balance := v_available - v_limit + greatest(0, v_debt2) * v_conv;
  v_primary_balance := CASE WHEN v_primary_balance <> round(v_primary_balance, 2) THEN round(v_primary_balance, 2) ELSE v_primary_balance END;
  v_debt2 := CASE WHEN v_debt2 <> round(v_debt2, 2) THEN round(v_debt2, 2) ELSE v_debt2 END;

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
