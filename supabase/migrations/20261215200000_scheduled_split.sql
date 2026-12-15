-- A repeating expense with a breakdown (scenarios approved by the owner on 2026-12-15): the daily
-- "Transporte" made of the bus, the taxi and the motoconcho. The rule keeps its parts, and each day
-- it records ONE movement with those parts inside, as "Desglosar recibo" does by hand.
--
-- Money rules:
--   * The rule's amount is the sum of its parts, worked out here, never typed apart from them.
--   * Every part has a category and an amount above 0; only an expense is broken down.
--   * A rule with parts is confirmed with other figures by changing the parts, never with a loose
--     total: the parts would stop adding up to it. The changed parts belong to that day only.
--   * A part whose category was deleted later is recorded without one, rather than failing the day.
--   * Additive: a rule without parts behaves exactly as before.

ALTER TABLE public.scheduled_transactions
  ADD COLUMN items jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(items) = 'array' AND jsonb_array_length(items) <= 30);
COMMENT ON COLUMN public.scheduled_transactions.items IS
  'The breakdown of a repeating expense: [{name, category_id, amount}]. Empty means no breakdown.';

-- The parts a pending day was confirmed with, when they differ from the rule's.
ALTER TABLE public.scheduled_occurrences
  ADD COLUMN items jsonb CHECK (items IS NULL OR jsonb_typeof(items) = 'array');

-- ---------------------------------------------------------------- the parts
-- Checks and tidies a list of parts for p_user: [{name, category_id, amount}], amounts rounded to
-- cents. Raises schedule_part_invalid with the part's number (from 1) when one has no category of
-- the person's, or no amount above 0.
CREATE FUNCTION public.schedule_items(p_items jsonb, p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_out jsonb := '[]'::jsonb;
  i jsonb;
  n integer := 0;
  v_amount numeric;
  v_category uuid;
  v_name text;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    PERFORM public.app_error('ybank.schedule_invalid_rule', 'El desglose no es válido', jsonb_build_object('field', 'items'), 'check_violation');
  END IF;
  IF jsonb_array_length(p_items) > 30 THEN
    PERFORM public.app_error('ybank.schedule_invalid_rule', 'El desglose tiene demasiadas partes', jsonb_build_object('field', 'items'), 'check_violation');
  END IF;
  FOR i IN SELECT x FROM jsonb_array_elements(p_items) x LOOP
    n := n + 1;
    v_amount := NULL;
    v_category := NULL;
    BEGIN
      v_amount := round((i->>'amount')::numeric, 2);
      v_category := nullif(i->>'category_id', '')::uuid;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      v_amount := NULL;
    END;
    v_name := left(btrim(coalesce(i->>'name', '')), 100);
    IF v_amount IS NULL OR v_amount <= 0 OR v_category IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.categories c WHERE c.id = v_category AND (c.user_id IS NULL OR c.user_id = p_user)) THEN
      PERFORM public.app_error('ybank.schedule_part_invalid',
        format('La parte %s necesita su categoría y un monto mayor que 0', n),
        jsonb_build_object('index', n), 'check_violation');
    END IF;
    v_out := v_out || jsonb_build_array(jsonb_build_object('name', v_name, 'category_id', v_category, 'amount', v_amount));
  END LOOP;
  RETURN v_out;
END $$;
REVOKE ALL ON FUNCTION public.schedule_items(jsonb, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- ---------------------------------------------------------------- save_schedule
-- Same as before, plus 'items': with parts, the amount is their sum (an amount sent along must
-- match it) and the rule has no category of its own.
CREATE OR REPLACE FUNCTION public.save_schedule(p_rule jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_today date := public.today_rd();
  v_id uuid := nullif(p_rule->>'id', '')::uuid;
  v_client uuid;
  v_type public.transaction_type;
  v_account uuid := nullif(p_rule->>'account_id', '')::uuid;
  v_dest uuid := nullif(p_rule->>'transfer_to_account_id', '')::uuid;
  v_amount numeric;
  v_category uuid := nullif(p_rule->>'category_id', '')::uuid;
  v_description text := btrim(coalesce(p_rule->>'description', ''));
  v_tags uuid[];
  v_payment public.payment_method;
  v_mode text := nullif(p_rule->>'mode', '');
  v_account_type public.account_type;
  v_items jsonb := '[]'::jsonb;
  v_items_total numeric;
  r record;
  s public.scheduled_transactions;
  v_occ uuid;
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  IF v_id IS NULL THEN
    IF coalesce(p_rule->>'client_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      PERFORM public.app_error('ybank.invalid_client_id', 'El identificador de la programación no es válido', '{}'::jsonb, 'invalid_parameter_value');
    END IF;
    v_client := (p_rule->>'client_id')::uuid;
    SELECT t.id INTO v_id FROM public.scheduled_transactions t WHERE t.user_id = v_user AND t.client_id = v_client;
    IF v_id IS NOT NULL THEN
      RETURN v_id;  -- a retry of the same create
    END IF;
  ELSE
    s := public.schedule_owned(v_id);
    IF s.ended_at IS NOT NULL THEN
      PERFORM public.app_error('ybank.schedule_ended', 'Esta programación ya terminó', '{}'::jsonb, 'check_violation');
    END IF;
  END IF;

  BEGIN
    v_type := (p_rule->>'type')::public.transaction_type;
    v_amount := round((p_rule->>'amount')::numeric, 2);
    v_payment := nullif(p_rule->>'payment_method', '')::public.payment_method;
  EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
    PERFORM public.app_error('ybank.schedule_invalid_rule', 'El movimiento no es válido', jsonb_build_object('field', 'type'), 'check_violation');
  END;
  IF v_type IS NULL OR v_account IS NULL THEN
    PERFORM public.app_error('ybank.type_and_account_required', 'Falta el tipo o la cuenta del movimiento', '{}'::jsonb, 'check_violation');
  END IF;

  -- The breakdown: only an expense has one, and then the amount is the sum of its parts.
  IF p_rule ? 'items' AND p_rule->'items' <> 'null'::jsonb AND p_rule->'items' <> '[]'::jsonb THEN
    IF v_type <> 'expense' THEN
      PERFORM public.app_error('ybank.schedule_invalid_rule', 'Solo un gasto se desglosa', jsonb_build_object('field', 'items'), 'check_violation');
    END IF;
    v_items := public.schedule_items(p_rule->'items', v_user);
    SELECT sum((i->>'amount')::numeric) INTO v_items_total FROM jsonb_array_elements(v_items) i;
    IF v_amount IS NOT NULL AND abs(v_amount - v_items_total) > 0.01 THEN
      PERFORM public.app_error('ybank.split_total_mismatch', format('La suma del desglose (%s) no coincide con el monto (%s)', v_items_total, v_amount),
        jsonb_build_object('itemsTotal', v_items_total, 'amount', v_amount), 'check_violation');
    END IF;
    v_amount := v_items_total;
    v_category := NULL;
  END IF;

  IF v_amount IS NULL OR v_amount <= 0 THEN
    PERFORM public.app_error('ybank.amount_must_be_positive', 'El monto debe ser mayor que 0', '{}'::jsonb, 'check_violation');
  END IF;
  IF char_length(v_description) > 200 THEN
    PERFORM public.app_error('ybank.schedule_invalid_rule', 'La descripción es muy larga', jsonb_build_object('field', 'description'), 'check_violation');
  END IF;

  -- Ownership is checked here: the engine later records as the owner from a SECURITY DEFINER
  -- function, where RLS does not filter.
  SELECT a.type INTO v_account_type FROM public.accounts a
  WHERE a.id = v_account AND a.user_id = v_user AND a.is_active IS NOT FALSE;
  IF NOT FOUND THEN
    PERFORM public.app_error('ybank.account_not_found', 'Cuenta no encontrada', '{}'::jsonb, 'no_data_found');
  END IF;
  IF v_type IN ('transfer', 'payment') THEN
    v_category := NULL;
    IF v_dest IS NOT NULL THEN
      IF v_dest = v_account THEN
        PERFORM public.app_error('ybank.same_account_transfer', 'La cuenta destino debe ser distinta de la de origen', '{}'::jsonb, 'check_violation');
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = v_dest AND a.user_id = v_user AND a.is_active IS NOT FALSE) THEN
        PERFORM public.app_error('ybank.destination_account_not_found', 'Cuenta destino no encontrada', '{}'::jsonb, 'no_data_found');
      END IF;
    END IF;
  ELSE
    v_dest := NULL;
  END IF;
  IF v_category IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.categories c WHERE c.id = v_category AND (c.user_id IS NULL OR c.user_id = v_user)) THEN
    PERFORM public.app_error('ybank.category_not_found', 'Categoría no encontrada', '{}'::jsonb, 'no_data_found');
  END IF;
  IF jsonb_typeof(p_rule->'tag_ids') = 'array' THEN
    SELECT coalesce(array_agg(DISTINCT t.id), '{}') INTO v_tags
    FROM public.tags t
    WHERE t.user_id = v_user
      AND t.id::text IN (SELECT jsonb_array_elements_text(p_rule->'tag_ids'));
  ELSE
    v_tags := CASE WHEN v_id IS NULL OR s.id IS NULL THEN '{}'::uuid[] ELSE s.tag_ids END;
  END IF;

  IF v_mode IS NULL THEN
    v_mode := CASE WHEN s.id IS NOT NULL THEN s.mode WHEN v_account_type = 'cash' THEN 'auto' ELSE 'ask' END;
  ELSIF v_mode NOT IN ('ask', 'auto') THEN
    PERFORM public.app_error('ybank.schedule_invalid_rule', 'Elige qué pasa el día que toca', jsonb_build_object('field', 'mode'), 'check_violation');
  END IF;

  SELECT * INTO r FROM public.schedule_rule_parts(p_rule);
  -- A rule that never falls on a date (it ends before its first one) is a mistake, not a rule.
  IF NOT EXISTS (SELECT 1 FROM public.schedule_dates(r.frequency, r.weekdays, r.month_day, r.starts_on, r.ends_on,
                                                     v_today, greatest(v_today, r.starts_on) + 400)) THEN
    PERFORM public.app_error('ybank.schedule_no_dates', 'Con esas fechas no se repite nunca', '{}'::jsonb, 'check_violation');
  END IF;

  IF s.id IS NULL THEN
    INSERT INTO public.scheduled_transactions
      (user_id, client_id, type, account_id, transfer_to_account_id, amount, category_id, description,
       tag_ids, payment_method, mode, frequency, weekdays, month_day, starts_on, ends_on, generate_from, items)
    VALUES
      (v_user, v_client, v_type, v_account, v_dest, v_amount, v_category, v_description,
       v_tags, v_payment, v_mode, r.frequency, r.weekdays, r.month_day, r.starts_on, r.ends_on,
       greatest(r.starts_on, v_today), v_items)
    RETURNING id INTO v_id;

    -- Today's movement, the one being typed.
    IF EXISTS (SELECT 1 FROM public.schedule_dates(r.frequency, r.weekdays, r.month_day, r.starts_on, r.ends_on, v_today, v_today)) THEN
      INSERT INTO public.scheduled_occurrences (schedule_id, user_id, due_date)
      VALUES (v_id, v_user, v_today)
      RETURNING id INTO v_occ;
      PERFORM public.scheduled_record(v_occ, NULL, false);
    END IF;
  ELSE
    -- What was already recorded keeps its parts: the change is for the days to come.
    UPDATE public.scheduled_transactions SET
      type = v_type, account_id = v_account, transfer_to_account_id = v_dest, amount = v_amount,
      category_id = v_category, description = v_description, tag_ids = v_tags, payment_method = v_payment,
      mode = v_mode, frequency = r.frequency, weekdays = r.weekdays, month_day = r.month_day,
      starts_on = r.starts_on, ends_on = r.ends_on, items = v_items,
      generate_from = greatest(generate_from, v_today)
    WHERE id = v_id;
  END IF;
  RETURN v_id;
END $$;

-- ---------------------------------------------------------------- recording a day
-- p_items: the parts this day is confirmed with, when the person changed them. A rule with parts
-- takes no loose p_amount that differs from its own.
DROP FUNCTION public.scheduled_record(uuid, numeric, boolean);
CREATE FUNCTION public.scheduled_record(p_occurrence uuid, p_amount numeric, p_check_funds boolean, p_items jsonb DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  o record;
  s record;
  a record;
  v_claims text := current_setting('request.jwt.claims', true);
  v_sub text := current_setting('request.jwt.claim.sub', true);
  v_id uuid;
  v_amount numeric;
  v_available numeric;
  v_items jsonb;
  v_split boolean;
  v_changed jsonb;
BEGIN
  SELECT * INTO o FROM public.scheduled_occurrences WHERE id = p_occurrence FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.app_error('ybank.occurrence_not_found', 'No encontramos esa fecha programada', '{}'::jsonb, 'no_data_found');
  END IF;
  SELECT * INTO s FROM public.scheduled_transactions WHERE id = o.schedule_id;
  v_split := jsonb_array_length(s.items) > 0;

  IF v_split THEN
    IF p_items IS NOT NULL AND p_items <> '[]'::jsonb THEN
      v_items := public.schedule_items(p_items, s.user_id);
      IF v_items <> s.items THEN
        v_changed := v_items;
      END IF;
    ELSE
      IF p_amount IS NOT NULL AND round(p_amount, 2) <> s.amount THEN
        PERFORM public.app_error('ybank.schedule_split_amount', 'Para cambiar el monto, cambia las partes', '{}'::jsonb, 'check_violation');
      END IF;
      v_items := s.items;
    END IF;
    SELECT sum((i->>'amount')::numeric) INTO v_amount FROM jsonb_array_elements(v_items) i;
  ELSE
    IF p_items IS NOT NULL AND p_items <> '[]'::jsonb THEN
      PERFORM public.app_error('ybank.schedule_invalid_rule', 'Esta programación no tiene desglose', jsonb_build_object('field', 'items'), 'check_violation');
    END IF;
    v_amount := round(coalesce(p_amount, s.amount), 2);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.accounts x WHERE x.id = s.account_id AND x.user_id = s.user_id AND x.is_active IS NOT FALSE)
     OR (s.transfer_to_account_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.accounts x WHERE x.id = s.transfer_to_account_id AND x.user_id = s.user_id AND x.is_active IS NOT FALSE)) THEN
    PERFORM public.app_error('ybank.schedule_account_inactive', 'La cuenta de esta programación está archivada', '{}'::jsonb, 'check_violation');
  END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', s.user_id, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', s.user_id::text, true);
  PERFORM set_config('ybank.origin', 'scheduled', true);
  v_id := public.save_transaction(jsonb_build_object(
    'client_id', o.id,
    'type', s.type,
    'account_id', s.account_id,
    'transfer_to_account_id', s.transfer_to_account_id,
    'amount', v_amount,
    'category_id', CASE WHEN v_split THEN NULL ELSE s.category_id END,
    'description', s.description,
    'date', o.due_date,
    'payment_method', coalesce(s.payment_method::text, CASE WHEN s.type IN ('transfer', 'payment') THEN 'transfer' END),
    'tag_ids', to_jsonb(s.tag_ids),
    -- A part whose category was deleted since is recorded without one.
    'items', CASE WHEN v_split THEN (
      SELECT jsonb_agg(jsonb_build_object(
               'name', i->>'name',
               'unit_price', (i->>'amount')::numeric,
               'category_id', (SELECT c.id FROM public.categories c WHERE c.id = nullif(i->>'category_id', '')::uuid)))
      FROM jsonb_array_elements(v_items) i) ELSE '[]'::jsonb END
  ));
  PERFORM set_config('ybank.origin', '', true);
  PERFORM set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  PERFORM set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);

  -- Checked on the balance the movement left (DGII tax included), and undone by the caller's
  -- subtransaction when refused.
  IF p_check_funds AND s.type <> 'income' THEN
    SELECT x.id, x.name, x.type, x.current_balance, x.credit_limit, x.linked_card_id INTO a
    FROM public.accounts x WHERE x.id = s.account_id;
    IF a.type = 'credit_card' THEN
      -- A two-currency card shares one limit between its sides; that is credit_card_summary's work
      -- and is not checked here.
      IF a.credit_limit IS NOT NULL AND a.linked_card_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM public.accounts l WHERE l.linked_card_id = a.id) THEN
        v_available := a.credit_limit + coalesce(a.current_balance, 0);
        IF v_available < 0 THEN
          PERFORM public.app_error('ybank.credit_limit_exceeded', format('No alcanzaba el disponible de %s', a.name),
            jsonb_build_object('accountId', a.id, 'accountName', a.name), 'check_violation');
        END IF;
      END IF;
    ELSIF coalesce(a.current_balance, 0) < 0 THEN
      PERFORM public.app_error('ybank.insufficient_balance', format('No alcanzaba el saldo de %s', a.name),
        jsonb_build_object('accountId', a.id, 'accountName', a.name), 'check_violation');
    END IF;
  END IF;

  UPDATE public.scheduled_occurrences
  SET status = 'recorded', transaction_id = v_id,
      amount = CASE WHEN v_amount <> s.amount THEN v_amount END,
      items = v_changed,
      reason_code = NULL, reason_params = '{}'::jsonb, resolved_at = now()
  WHERE id = o.id;
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.scheduled_record(uuid, numeric, boolean, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- ---------------------------------------------------------------- confirming and undoing
-- Confirm a pending date: records its movement, with p_amount when the person changed it, or with
-- p_items when the rule has parts and they changed them (the rule keeps its own). A second call
-- returns the same movement. Returns the movement's id.
DROP FUNCTION public.confirm_occurrence(uuid, numeric);
CREATE FUNCTION public.confirm_occurrence(p_occurrence uuid, p_amount numeric DEFAULT NULL, p_items jsonb DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  o public.scheduled_occurrences;
BEGIN
  IF auth.uid() IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  SELECT * INTO o FROM public.scheduled_occurrences x WHERE x.id = p_occurrence AND x.user_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.app_error('ybank.occurrence_not_found', 'No encontramos esa fecha programada', '{}'::jsonb, 'no_data_found');
  END IF;
  IF o.status = 'recorded' THEN
    RETURN o.transaction_id;
  END IF;
  IF o.status = 'skipped' THEN
    PERFORM public.app_error('ybank.occurrence_skipped', 'Ese día se saltó: deshaz el salto para anotarlo', '{}'::jsonb, 'check_violation');
  END IF;
  IF p_amount IS NOT NULL AND p_amount <= 0 THEN
    PERFORM public.app_error('ybank.amount_must_be_positive', 'El monto debe ser mayor que 0', '{}'::jsonb, 'check_violation');
  END IF;
  RETURN public.scheduled_record(o.id, p_amount, false, p_items);
END $$;
REVOKE ALL ON FUNCTION public.confirm_occurrence(uuid, numeric, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_occurrence(uuid, numeric, jsonb) TO authenticated;

-- Undo also forgets the parts that day was confirmed with.
CREATE OR REPLACE FUNCTION public.undo_occurrence(p_occurrence uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  o public.scheduled_occurrences;
BEGIN
  IF auth.uid() IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  SELECT * INTO o FROM public.scheduled_occurrences x WHERE x.id = p_occurrence AND x.user_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.app_error('ybank.occurrence_not_found', 'No encontramos esa fecha programada', '{}'::jsonb, 'no_data_found');
  END IF;
  IF o.status <> 'recorded' THEN
    RETURN;
  END IF;
  PERFORM public.delete_transaction(o.transaction_id);
  UPDATE public.scheduled_occurrences
  SET status = 'pending', transaction_id = NULL, amount = NULL, items = NULL, resolved_at = NULL,
      reason_code = NULL, reason_params = '{}'::jsonb
  WHERE id = o.id;
END $$;

-- ---------------------------------------------------------------- what comes
-- Same rows as before, plus 'items': the parts of that day (the confirmed ones when they changed,
-- otherwise the rule's), empty when the rule has no breakdown.
DROP FUNCTION public.upcoming_scheduled(date, date);
CREATE FUNCTION public.upcoming_scheduled(p_from date, p_to date)
RETURNS TABLE (
  schedule_id uuid,
  due_date date,
  status text,
  occurrence_id uuid,
  transaction_id uuid,
  mode text,
  type public.transaction_type,
  account_id uuid,
  transfer_to_account_id uuid,
  currency public.currency_code,
  amount numeric,
  category_id uuid,
  description text,
  reason_code text,
  reason_params jsonb,
  items jsonb
)
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 400 THEN
    PERFORM public.app_error('ybank.invalid_date_range', 'El rango de fechas no es válido', '{}'::jsonb, 'check_violation');
  END IF;
  RETURN QUERY
  WITH planned AS (
    SELECT st.id AS schedule_id, d AS due_date
    FROM public.scheduled_transactions st,
         LATERAL public.schedule_dates(st.frequency, st.weekdays, st.month_day, st.starts_on, st.ends_on,
                                       greatest(p_from, st.generate_from), p_to) d
    WHERE st.user_id = (SELECT auth.uid()) AND st.paused_at IS NULL AND st.ended_at IS NULL
  ), keys AS (
    SELECT p.schedule_id, p.due_date FROM planned p
    UNION
    SELECT o.schedule_id, o.due_date FROM public.scheduled_occurrences o
    WHERE o.user_id = (SELECT auth.uid()) AND o.due_date BETWEEN p_from AND p_to
  )
  SELECT k.schedule_id, k.due_date,
         coalesce(o.status, 'planned'), o.id, o.transaction_id,
         st.mode, st.type, st.account_id, st.transfer_to_account_id, a.currency,
         coalesce(o.amount, st.amount), st.category_id, st.description,
         o.reason_code, coalesce(o.reason_params, '{}'::jsonb),
         coalesce(o.items, st.items)
  FROM keys k
  JOIN public.scheduled_transactions st ON st.id = k.schedule_id
  JOIN public.accounts a ON a.id = st.account_id
  LEFT JOIN public.scheduled_occurrences o ON o.schedule_id = k.schedule_id AND o.due_date = k.due_date
  ORDER BY k.due_date, st.created_at;
END $$;
REVOKE ALL ON FUNCTION public.upcoming_scheduled(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upcoming_scheduled(date, date) TO authenticated;
