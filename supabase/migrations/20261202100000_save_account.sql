-- save_account: create or edit an account in one atomic call (doc 04: no business rules in clients).
--
-- Creating and editing accounts was orchestrated by the Next.js Server Actions in up to five
-- separate calls (update the fields, create or link the dollar side, sync "include in net worth",
-- then set balances), with the plan in TypeScript (planCardSave). A mobile app would have had to
-- copy that logic, and a failure halfway left an account half-saved. save_account does the same,
-- in one transaction, for every client:
--
--   p.id absent   -> create. A credit card with dollar_side.mode = 'create' goes through
--                    create_credit_card (both sides, opening debts derived in Postgres); its style
--                    and net-worth flag are saved in the same call.
--   p.id present  -> edit: only the keys sent change. The dollar side of a dual card keeps its
--                    shared limit and inherits "include in net worth"; a dual card keeps its
--                    currency. Balances change only when an amount was sent (available_balance,
--                    debt_secondary, current_balance), always as an "Ajuste de saldo" written by
--                    set_account_balance / set_account_available / set_card_balances.
--
-- Returns {id, adjusted}: adjusted says whether a balance adjustment was recorded.

CREATE FUNCTION public.save_account(p jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_id uuid := nullif(p->>'id', '')::uuid;
  v_stored public.accounts;
  v_type public.account_type;
  v_is_card boolean;
  v_is_secondary boolean;
  v_is_dual_primary boolean;
  v_add_dollar text := p->'dollar_side'->>'mode';
  v_available numeric := nullif(p->>'available_balance', '')::numeric;
  v_debt2 numeric := nullif(p->>'debt_secondary', '')::numeric;
  v_side uuid;
  v_opening numeric;
  v_adjusted boolean := false;
  v_adjustment uuid;
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  IF v_add_dollar IS NOT NULL AND v_add_dollar NOT IN ('create', 'link') THEN
    PERFORM public.app_error('ybank.invalid_dollar_side', 'Opción de saldo en dólares no válida', '{}'::jsonb, 'invalid_parameter_value');
  END IF;

  -- ------------------------------------------------------------------ create
  IF v_id IS NULL THEN
    IF btrim(coalesce(p->>'name', '')) = '' THEN
      PERFORM public.app_error('ybank.name_required', 'El nombre es requerido', '{}'::jsonb, 'check_violation');
    END IF;
    v_type := (p->>'type')::public.account_type;
    IF v_type = 'credit_card' AND coalesce(nullif(p->>'credit_limit', '')::numeric, 0) <= 0 THEN
      PERFORM public.app_error('ybank.credit_limit_required', 'El límite de crédito es obligatorio para tarjetas de crédito', '{}'::jsonb, 'check_violation');
    END IF;

    IF v_type = 'credit_card' AND v_add_dollar = 'create' THEN
      v_id := public.create_credit_card(jsonb_build_object(
        'name', p->>'name', 'institution_id', p->>'institution_id', 'currency', p->>'currency',
        'credit_limit', p->>'credit_limit', 'available', p->>'available_balance', 'dual', true,
        'debt_secondary', coalesce(v_debt2, 0), 'usd_rate', p->>'usd_rate',
        'last_4_digits', nullif(p->>'last_4_digits', ''), 'network', p->>'network',
        'cutoff_day', p->>'cutoff_day', 'payoff_day', p->>'payoff_day'));
      UPDATE public.accounts SET
        color = coalesce(nullif(p->>'color', ''), '#0f172a'),
        color_secondary = nullif(p->>'color_secondary', ''),
        expiry_date = nullif(p->>'expiry_date', ''),
        custom_pattern = coalesce(nullif(p->>'custom_pattern', ''), 'curve')::public.custom_pattern,
        custom_text_theme = coalesce(nullif(p->>'custom_text_theme', ''), 'light')::public.custom_text_theme,
        include_in_net_worth = coalesce((p->>'include_in_net_worth')::boolean, true),
        card_base = coalesce(nullif(p->>'card_base', ''), card_base),
        card_shape_intensity = coalesce(nullif(p->>'card_shape_intensity', '')::smallint, card_shape_intensity),
        card_finish = coalesce(nullif(p->>'card_finish', ''), card_finish)
      WHERE id = v_id;
      UPDATE public.accounts SET include_in_net_worth = coalesce((p->>'include_in_net_worth')::boolean, true)
      WHERE linked_card_id = v_id;
      RETURN jsonb_build_object('id', v_id, 'adjusted', false);
    END IF;

    -- A card is entered by what is left: its opening debt is available - limit.
    v_opening := CASE WHEN v_type = 'credit_card' AND v_available IS NOT NULL
                      THEN v_available - nullif(p->>'credit_limit', '')::numeric
                      ELSE coalesce(nullif(p->>'initial_balance', '')::numeric, 0) END;
    INSERT INTO public.accounts
      (user_id, name, institution_id, type, currency, initial_balance, current_balance, last_4_digits, credit_limit,
       cutoff_day, payoff_day, expiry_date, color, color_secondary, network, card_base, card_shape_intensity, card_finish,
       custom_pattern, custom_text_theme, is_active, include_in_net_worth)
    VALUES
      (v_user, btrim(p->>'name'), nullif(p->>'institution_id', '')::uuid, v_type,
       coalesce(nullif(p->>'currency', ''), 'DOP')::public.currency_code, v_opening, v_opening,
       nullif(p->>'last_4_digits', ''), nullif(p->>'credit_limit', '')::numeric,
       nullif(p->>'cutoff_day', '')::int, nullif(p->>'payoff_day', '')::int, nullif(p->>'expiry_date', ''),
       coalesce(nullif(p->>'color', ''), '#0f172a'), nullif(p->>'color_secondary', ''), nullif(p->>'network', ''),
       coalesce(nullif(p->>'card_base', ''), 'textured'), coalesce(nullif(p->>'card_shape_intensity', '')::smallint, 1),
       coalesce(nullif(p->>'card_finish', ''), 'matte'),
       coalesce(nullif(p->>'custom_pattern', ''), 'curve')::public.custom_pattern,
       coalesce(nullif(p->>'custom_text_theme', ''), 'light')::public.custom_text_theme,
       coalesce((p->>'is_active')::boolean, true), coalesce((p->>'include_in_net_worth')::boolean, true))
    RETURNING id INTO v_id;
    RETURN jsonb_build_object('id', v_id, 'adjusted', false);
  END IF;

  -- ------------------------------------------------------------------ edit
  -- RLS: only the caller's own account.
  SELECT * INTO v_stored FROM public.accounts a WHERE a.id = v_id FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.app_error('ybank.account_not_found', 'Cuenta no encontrada', '{}'::jsonb, 'no_data_found');
  END IF;
  IF p ? 'name' AND btrim(coalesce(p->>'name', '')) = '' THEN
    PERFORM public.app_error('ybank.name_required', 'El nombre es requerido', '{}'::jsonb, 'check_violation');
  END IF;
  v_type := coalesce(nullif(p->>'type', '')::public.account_type, v_stored.type);
  v_is_card := v_type = 'credit_card';
  v_is_secondary := v_stored.linked_card_id IS NOT NULL;
  v_is_dual_primary := EXISTS (SELECT 1 FROM public.accounts a WHERE a.linked_card_id = v_id);
  IF v_is_card AND NOT v_is_secondary
     AND coalesce(CASE WHEN p ? 'credit_limit' THEN nullif(p->>'credit_limit', '')::numeric ELSE v_stored.credit_limit END, 0) <= 0 THEN
    PERFORM public.app_error('ybank.credit_limit_required', 'Primero define el límite de crédito', '{}'::jsonb, 'check_violation');
  END IF;

  -- The fields sent (not money). The dollar side shares its card's limit and net-worth flag; a dual
  -- card keeps its currency (validate_card_link).
  UPDATE public.accounts SET
    name = CASE WHEN p ? 'name' THEN btrim(p->>'name') ELSE name END,
    institution_id = CASE WHEN p ? 'institution_id' THEN nullif(p->>'institution_id', '')::uuid ELSE institution_id END,
    type = v_type,
    currency = CASE WHEN p ? 'currency' AND NOT v_is_dual_primary THEN (p->>'currency')::public.currency_code ELSE currency END,
    credit_limit = CASE WHEN p ? 'credit_limit' AND NOT v_is_secondary THEN nullif(p->>'credit_limit', '')::numeric ELSE credit_limit END,
    cutoff_day = CASE WHEN p ? 'cutoff_day' THEN nullif(p->>'cutoff_day', '')::int ELSE cutoff_day END,
    payoff_day = CASE WHEN p ? 'payoff_day' THEN nullif(p->>'payoff_day', '')::int ELSE payoff_day END,
    last_4_digits = CASE WHEN p ? 'last_4_digits' THEN nullif(p->>'last_4_digits', '') ELSE last_4_digits END,
    network = CASE WHEN p ? 'network' THEN nullif(p->>'network', '') ELSE network END,
    expiry_date = CASE WHEN p ? 'expiry_date' THEN nullif(p->>'expiry_date', '') ELSE expiry_date END,
    color = CASE WHEN p ? 'color' THEN nullif(p->>'color', '') ELSE color END,
    color_secondary = CASE WHEN p ? 'color_secondary' THEN nullif(p->>'color_secondary', '') ELSE color_secondary END,
    custom_pattern = CASE WHEN p ? 'custom_pattern' THEN (p->>'custom_pattern')::public.custom_pattern ELSE custom_pattern END,
    custom_text_theme = CASE WHEN p ? 'custom_text_theme' THEN (p->>'custom_text_theme')::public.custom_text_theme ELSE custom_text_theme END,
    card_base = CASE WHEN p ? 'card_base' THEN p->>'card_base' ELSE card_base END,
    card_shape_intensity = CASE WHEN p ? 'card_shape_intensity' THEN (p->>'card_shape_intensity')::smallint ELSE card_shape_intensity END,
    card_finish = CASE WHEN p ? 'card_finish' THEN p->>'card_finish' ELSE card_finish END,
    is_active = CASE WHEN p ? 'is_active' THEN (p->>'is_active')::boolean ELSE is_active END,
    include_in_net_worth = CASE WHEN p ? 'include_in_net_worth' AND NOT v_is_secondary THEN (p->>'include_in_net_worth')::boolean ELSE include_in_net_worth END
  WHERE id = v_id;
  IF v_is_dual_primary AND p ? 'include_in_net_worth' THEN
    UPDATE public.accounts SET include_in_net_worth = (p->>'include_in_net_worth')::boolean WHERE linked_card_id = v_id;
  END IF;

  IF v_is_card AND NOT v_is_secondary THEN
    IF v_is_dual_primary THEN
      v_add_dollar := NULL; -- already dual
    END IF;
    IF v_add_dollar = 'create' THEN
      -- An opening balance, not spending (like any new account); validate_card_link checks the link.
      INSERT INTO public.accounts
        (user_id, name, type, currency, institution_id, initial_balance, current_balance, last_4_digits, network,
         cutoff_day, payoff_day, is_active, include_in_net_worth, linked_card_id)
      SELECT a.user_id, a.name || ' ' || CASE WHEN a.currency = 'DOP' THEN 'USD' ELSE 'DOP' END, 'credit_card',
             (CASE WHEN a.currency = 'DOP' THEN 'USD' ELSE 'DOP' END)::public.currency_code, a.institution_id,
             -coalesce(v_debt2, 0), -coalesce(v_debt2, 0), a.last_4_digits, a.network, a.cutoff_day, a.payoff_day,
             true, a.include_in_net_worth, a.id
      FROM public.accounts a WHERE a.id = v_id;
    ELSIF v_add_dollar = 'link' THEN
      PERFORM public.link_credit_cards(v_id, (p->'dollar_side'->>'account_id')::uuid);
      UPDATE public.accounts SET include_in_net_worth = (SELECT a.include_in_net_worth FROM public.accounts a WHERE a.id = v_id)
      WHERE id = (p->'dollar_side'->>'account_id')::uuid;
    END IF;

    -- Balances only when an amount was sent: saving the style of a dual card must not adjust it
    -- because today's rate moved.
    IF v_is_dual_primary OR v_add_dollar IS NOT NULL THEN
      IF v_available IS NOT NULL THEN
        PERFORM public.set_card_balances(v_id, v_available,
          CASE WHEN v_add_dollar = 'create' THEN NULL ELSE v_debt2 END,  -- a side created now already holds its debt
          nullif(p->>'usd_rate', '')::numeric);
        v_adjusted := true;
      ELSIF v_debt2 IS NOT NULL AND v_is_dual_primary THEN
        SELECT a.id INTO v_side FROM public.accounts a WHERE a.linked_card_id = v_id;
        v_adjustment := public.set_account_balance(v_side, -v_debt2);
        v_adjusted := v_adjustment IS NOT NULL;
      END IF;
    ELSIF v_available IS NOT NULL THEN
      v_adjustment := public.set_account_available(v_id, v_available);
      v_adjusted := v_adjustment IS NOT NULL;
    END IF;
  ELSIF NOT v_is_secondary AND p ? 'current_balance' THEN
    v_adjustment := public.set_account_balance(v_id, (p->>'current_balance')::numeric);
    v_adjusted := v_adjustment IS NOT NULL;
  END IF;

  RETURN jsonb_build_object('id', v_id, 'adjusted', v_adjusted);
END $$;

REVOKE ALL ON FUNCTION public.save_account(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_account(jsonb) TO authenticated;
