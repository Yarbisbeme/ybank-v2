-- Exchange rates in the database (backend plan, step 2; doc 04: no money rules in a frontend).
--
-- Until now the Next.js server fetched the market rate (open.er-api.com), added each bank's spread
-- and computed the destination amount of cross-currency transfers with toFixed(2). A mobile app
-- would have had to copy all of it. Now:
--   * market_rates keeps one USD/DOP rate per day (RD date), fetched by pg_cron + pg_net.
--   * bank_rate() = market rate + the bank's sell spread, or - its buy spread, rounded to the cent.
--   * save_transaction() derives the missing side of a cross-currency transfer (target or source
--     amount) with the rate from the receipt, or the bank's rate when none is given.
--   * create_credit_card / set_card_balances / credit_card_summary fall back to the bank's rate.
--
-- No made-up rate (owner's decision, 2026-11-30): without a rate from the last 3 days these
-- functions answer NULL / ybank.exchange_rate_unavailable, never a fixed number.
-- A 'manual' rate (pinned by an operator or the E2E setup) wins over fetched ones while recent.

CREATE TABLE public.market_rates (
  base text NOT NULL DEFAULT 'USD',
  quote text NOT NULL DEFAULT 'DOP',
  rate_date date NOT NULL,
  rate numeric(12, 4) NOT NULL CHECK (rate > 0),
  source text NOT NULL CHECK (source IN ('api', 'manual')),
  fetched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (base, quote, rate_date)
);
COMMENT ON TABLE public.market_rates IS 'USD/DOP market rate, one row per RD day. Written only by store_market_rate().';

ALTER TABLE public.market_rates ENABLE ROW LEVEL SECURITY;
-- Public market data: every signed-in user reads it; nobody writes it through the API.
CREATE POLICY market_rates_select ON public.market_rates FOR SELECT TO authenticated USING (true);

-- pg_net answers asynchronously: the request id waits here until the next tick reads the answer.
CREATE TABLE public.market_rate_requests (
  request_id bigint PRIMARY KEY,
  requested_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.market_rate_requests ENABLE ROW LEVEL SECURITY;

-- Saves a rate for an RD day. A fetched rate never replaces a manual one, and a fetched rate that
-- moved more than 20% from the last week's is refused (a broken or inverted API answer must not
-- turn into balances). Returns whether the rate was saved.
CREATE FUNCTION public.store_market_rate(p_rate numeric, p_source text DEFAULT 'api', p_date date DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_date date := coalesce(p_date, public.today_rd());
  v_last numeric;
BEGIN
  IF p_rate IS NULL OR p_rate <= 0 OR p_source NOT IN ('api', 'manual') THEN
    RETURN false;
  END IF;
  IF p_source = 'api' THEN
    SELECT m.rate INTO v_last FROM public.market_rates m
    WHERE m.base = 'USD' AND m.quote = 'DOP' AND m.rate_date BETWEEN v_date - 7 AND v_date
    ORDER BY m.rate_date DESC LIMIT 1;
    IF v_last IS NOT NULL AND abs(p_rate - v_last) > v_last * 0.2 THEN
      RAISE WARNING 'market rate % refused: last known is %', p_rate, v_last;
      RETURN false;
    END IF;
  END IF;
  INSERT INTO public.market_rates (base, quote, rate_date, rate, source, fetched_at)
  VALUES ('USD', 'DOP', v_date, round(p_rate, 4), p_source, now())
  ON CONFLICT (base, quote, rate_date) DO UPDATE
    SET rate = EXCLUDED.rate, source = EXCLUDED.source, fetched_at = EXCLUDED.fetched_at
    WHERE public.market_rates.source = 'api' OR EXCLUDED.source = 'manual';
  RETURN FOUND;
END $$;

REVOKE ALL ON FUNCTION public.store_market_rate(numeric, text, date) FROM PUBLIC, anon, authenticated;

-- Cron tick: stores the answers that arrived, then asks again when today's fetched rate is more
-- than an hour old. Returns the new request id, or NULL when nothing was asked.
CREATE FUNCTION public.refresh_market_rate()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  r record;
  v_rate numeric;
  v_request bigint;
BEGIN
  FOR r IN
    SELECT q.request_id, q.requested_at, h.status_code, h.content
    FROM public.market_rate_requests q LEFT JOIN net._http_response h ON h.id = q.request_id
  LOOP
    IF r.status_code IS NULL AND r.requested_at > now() - interval '15 minutes' THEN
      CONTINUE; -- still on its way
    END IF;
    IF r.status_code = 200 THEN
      BEGIN
        IF r.content::jsonb->>'result' = 'success' THEN
          v_rate := (r.content::jsonb #>> '{rates,DOP}')::numeric;
          PERFORM public.store_market_rate(v_rate, 'api');
        END IF;
      EXCEPTION WHEN others THEN
        RAISE WARNING 'market rate answer unreadable: %', SQLERRM;
      END;
    END IF;
    DELETE FROM public.market_rate_requests WHERE request_id = r.request_id;
  END LOOP;

  IF EXISTS (SELECT 1 FROM public.market_rate_requests)
     OR EXISTS (SELECT 1 FROM public.market_rates m
                WHERE m.base = 'USD' AND m.quote = 'DOP' AND m.rate_date = public.today_rd()
                  AND (m.source = 'manual' OR m.fetched_at > now() - interval '1 hour')) THEN
    RETURN NULL;
  END IF;
  v_request := net.http_get(url := 'https://open.er-api.com/v6/latest/USD', timeout_milliseconds := 10000);
  INSERT INTO public.market_rate_requests (request_id) VALUES (v_request);
  RETURN v_request;
END $$;

REVOKE ALL ON FUNCTION public.refresh_market_rate() FROM PUBLIC, anon, authenticated;

SELECT cron.schedule('market-rate-refresh', '*/10 * * * *', 'SELECT public.refresh_market_rate()');

-- The rate in use: a recent manual one first, else the newest of the last 3 days. No row = no rate.
CREATE FUNCTION public.market_rate()
RETURNS TABLE (rate numeric, rate_date date, source text)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT m.rate, m.rate_date, m.source
  FROM public.market_rates m
  WHERE m.base = 'USD' AND m.quote = 'DOP' AND m.rate_date >= public.today_rd() - 3
  ORDER BY (m.source = 'manual') DESC, m.rate_date DESC
  LIMIT 1
$$;

-- DOP per USD that the bank applies: 'sell' when it sells dollars to the user (DOP -> USD),
-- 'buy' when it buys them (USD -> DOP). Without an institution, the market rate as is.
CREATE FUNCTION public.bank_rate(p_institution uuid, p_operation text DEFAULT 'sell')
RETURNS numeric
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT round(CASE WHEN p_operation = 'buy'
                    THEN m.rate - coalesce(i.exchange_rate_buy_adjustment, 0)
                    ELSE m.rate + coalesce(i.exchange_rate_adjustment, 0) END, 2)
  FROM public.market_rate() m
  LEFT JOIN public.institutions i ON i.id = p_institution
$$;

-- What the screens show next to a rate (replaces getSmartRate in the Next.js server).
-- NULL when there is no rate.
CREATE FUNCTION public.exchange_rate_quote(p_institution uuid, p_operation text DEFAULT 'sell')
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'rate', public.bank_rate(p_institution, p_operation),
    'baseRate', m.rate,
    'margin', CASE WHEN p_operation = 'buy' THEN coalesce(i.exchange_rate_buy_adjustment, 0)
                   ELSE coalesce(i.exchange_rate_adjustment, 0) END,
    'operation', CASE WHEN p_operation = 'buy' THEN 'buy' ELSE 'sell' END,
    'institutionName', i.name,
    'rateDate', m.rate_date)
  FROM public.market_rate() m
  LEFT JOIN public.institutions i ON i.id = p_institution
$$;

GRANT EXECUTE ON FUNCTION public.market_rate(), public.bank_rate(uuid, text), public.exchange_rate_quote(uuid, text) TO authenticated, service_role;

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

CREATE OR REPLACE FUNCTION public.set_card_balances(p_card_id uuid, p_available numeric, p_debt_secondary numeric DEFAULT NULL::numeric, p_usd_rate numeric DEFAULT NULL::numeric)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_sum record;
  v_rate numeric;
  v_debt2 numeric;
  v_usd_rate numeric := p_usd_rate;
BEGIN
  IF v_usd_rate IS NULL THEN
    SELECT public.bank_rate(a.institution_id, 'sell') INTO v_usd_rate FROM public.accounts a WHERE a.id = p_card_id;
  END IF;
  SELECT * INTO v_sum FROM public.credit_card_summary(p_card_id, v_usd_rate);
  IF v_sum.primary_id IS NULL THEN
    PERFORM public.app_error('ybank.card_not_found', 'Tarjeta no encontrada', '{}'::jsonb, 'no_data_found');
  END IF;
  IF coalesce(v_sum.credit_limit, 0) <= 0 THEN
    PERFORM public.app_error('ybank.credit_limit_required', 'Primero define el límite de crédito', '{}'::jsonb, 'check_violation');
  END IF;

  IF v_sum.secondary_id IS NOT NULL THEN
    IF v_usd_rate IS NULL OR v_usd_rate <= 0 THEN
      PERFORM public.app_error('ybank.dual_card_rate_required', 'Se necesita la tasa para una tarjeta bimoneda', '{}'::jsonb, 'check_violation');
    END IF;
    -- Without a new secondary debt, the current one is kept.
    v_debt2 := coalesce(p_debt_secondary, v_sum.debt_secondary);
    IF p_debt_secondary IS NOT NULL THEN
      PERFORM public.set_account_balance(v_sum.secondary_id, -p_debt_secondary);
    END IF;
    v_rate := CASE WHEN v_sum.currency = 'DOP' THEN v_usd_rate ELSE 1 / v_usd_rate END;
    PERFORM public.set_account_balance(v_sum.primary_id, p_available - v_sum.credit_limit + greatest(0, v_debt2) * v_rate);
  ELSE
    PERFORM public.set_account_balance(v_sum.primary_id, p_available - v_sum.credit_limit);
  END IF;
END $function$;

CREATE OR REPLACE FUNCTION public.credit_card_summary(p_card_id uuid, p_usd_rate numeric DEFAULT NULL::numeric)
 RETURNS TABLE(primary_id uuid, secondary_id uuid, currency text, credit_limit numeric, debt_primary numeric, debt_secondary numeric, favor_primary numeric, favor_secondary numeric, available numeric, used_percent numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  WITH pick AS (
    SELECT coalesce(a.linked_card_id, a.id) AS pid FROM public.accounts a WHERE a.id = p_card_id
  ),
  p AS (SELECT a.* FROM public.accounts a JOIN pick ON a.id = pick.pid),
  s AS (SELECT a.* FROM public.accounts a JOIN pick ON a.linked_card_id = pick.pid),
  -- Secondary amounts converted to the primary currency.
  usd AS (SELECT coalesce(p_usd_rate, public.bank_rate(p.institution_id, 'sell')) AS v FROM p),
  rate AS (
    SELECT CASE
      WHEN NOT EXISTS (SELECT 1 FROM s) THEN 0
      WHEN (SELECT currency FROM p) = 'DOP' AND (SELECT currency FROM s) = 'USD' THEN coalesce((SELECT v FROM usd), 0)
      WHEN (SELECT currency FROM p) = 'USD' AND (SELECT currency FROM s) = 'DOP' AND coalesce((SELECT v FROM usd), 0) > 0 THEN 1 / (SELECT v FROM usd)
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
$function$;
