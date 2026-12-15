-- Scheduled movements (docs/propuestas/movimientos-programados.md, scenarios approved by the owner on
-- 2026-12-15): a rule that repeats a movement, like the daily bus fare, a monthly transfer to a
-- relative or a weekly side income. Phase 1 is the database only; the screens come in later PRs.
--
-- Money rules:
--   * A rule never moves a balance by itself. On the day it is due the engine either records the
--     movement through save_transaction (mode 'auto', origin 'scheduled') or leaves an occurrence
--     pending for the person to confirm (mode 'ask'). Balances move only through the usual trigger.
--   * One occurrence per rule and date (UNIQUE), and the movement's id is the occurrence's id, so
--     running the engine twice, or confirming twice, never records twice.
--   * 'auto' records only when the money is there: if the account would go below zero, or a card
--     past its limit, the occurrence waits in review with the reason. A missing exchange rate or
--     any other refusal of save_transaction is kept the same way, with its error key.
--   * A due date the engine missed (it did not run that day) is never recorded on its own with an
--     old date: it becomes pending, for the person to confirm or skip.
--   * A start date in the past, a pause or an end never fill in the dates that went by.
--   * Deleting a recorded movement marks that day as skipped: it is not created again.
--
-- Everything is pure SQL and pg_cron ($0). The tables are readable under RLS and written only by the
-- functions below, so the web and the future mobile apps share one contract (doc 04).

-- ---------------------------------------------------------------- origin
ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS transactions_origin_check;
ALTER TABLE public.transactions ADD CONSTRAINT transactions_origin_check
  CHECK (origin = ANY (ARRAY['manual'::text, 'email_auto'::text, 'email_reviewed'::text, 'adjustment'::text, 'statement'::text, 'scheduled'::text]));
COMMENT ON COLUMN public.transactions.origin IS
  'Who created the movement: manual, email_auto, email_reviewed, adjustment, statement or scheduled.';

-- ---------------------------------------------------------------- tables
CREATE TABLE public.scheduled_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  -- The app's id for the create: a retry returns the same rule.
  client_id uuid NOT NULL,
  type public.transaction_type NOT NULL,
  account_id uuid NOT NULL REFERENCES public.accounts (id) ON DELETE CASCADE,
  transfer_to_account_id uuid REFERENCES public.accounts (id) ON DELETE CASCADE,
  -- What leaves the account (a transfer between currencies gets the other side from the bank's
  -- rate on the day it is recorded, like any transfer).
  amount numeric NOT NULL CHECK (amount > 0),
  category_id uuid REFERENCES public.categories (id) ON DELETE SET NULL,
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 200),
  tag_ids uuid[] NOT NULL DEFAULT '{}',
  payment_method public.payment_method,
  -- ask: on the day, the person confirms it. auto: the engine records it.
  mode text NOT NULL CHECK (mode IN ('ask', 'auto')),
  -- daily and weekly repeat on the ISO weekdays in weekdays (1 = Monday); the screen tells them
  -- apart. monthly repeats on month_day, or the month's last day when it is shorter.
  -- semimonthly ("quincena") is the 15th and the last day of every month.
  frequency text NOT NULL CHECK (frequency IN ('daily', 'weekly', 'semimonthly', 'monthly')),
  weekdays smallint[],
  month_day smallint CHECK (month_day BETWEEN 1 AND 31),
  starts_on date NOT NULL,
  ends_on date,
  -- The first date the engine looks at. A start date in the past, a resume or an edit move it to
  -- today, so the dates that already went by are never filled in.
  generate_from date NOT NULL,
  paused_at timestamptz,
  -- 'by_user' or 'account_archived'.
  pause_reason text CHECK (pause_reason IN ('by_user', 'account_archived')),
  ended_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, client_id),
  CHECK (account_id <> transfer_to_account_id),
  CHECK (transfer_to_account_id IS NULL OR type IN ('transfer', 'payment')),
  CHECK (ends_on IS NULL OR ends_on >= starts_on),
  CHECK ((paused_at IS NULL) = (pause_reason IS NULL)),
  CHECK (frequency NOT IN ('daily', 'weekly') OR (cardinality(weekdays) BETWEEN 1 AND 7 AND weekdays <@ ARRAY[1, 2, 3, 4, 5, 6, 7]::smallint[])),
  CHECK (frequency <> 'monthly' OR month_day IS NOT NULL)
);
CREATE INDEX scheduled_transactions_user ON public.scheduled_transactions (user_id);
CREATE INDEX scheduled_transactions_account ON public.scheduled_transactions (account_id);
CREATE INDEX scheduled_transactions_destination ON public.scheduled_transactions (transfer_to_account_id)
  WHERE transfer_to_account_id IS NOT NULL;
COMMENT ON TABLE public.scheduled_transactions IS
  'Rules that repeat a movement (scheduled movements). Written only by save_schedule, pause_schedule and end_schedule.';

CREATE TABLE public.scheduled_occurrences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id uuid NOT NULL REFERENCES public.scheduled_transactions (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  due_date date NOT NULL,
  -- pending: waits for the person (mode ask, a refusal, or a missed day). recorded: the movement
  -- exists (its id is this occurrence's id). skipped: that day does not happen.
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'recorded', 'skipped')),
  transaction_id uuid REFERENCES public.transactions (id) ON DELETE SET NULL,
  -- The amount recorded, when the person confirmed another one; the rule keeps its own.
  amount numeric CHECK (amount > 0),
  -- Why it waits: missed_day, insufficient_balance, credit_limit_exceeded, or the key of any other
  -- refusal (exchange_rate_unavailable…), without 'ybank.'. The screen translates it.
  reason_code text,
  reason_params jsonb NOT NULL DEFAULT '{}'::jsonb,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (schedule_id, due_date),
  CHECK (status <> 'recorded' OR transaction_id IS NOT NULL)
);
CREATE INDEX scheduled_occurrences_user_status ON public.scheduled_occurrences (user_id, status, due_date);
CREATE INDEX scheduled_occurrences_transaction ON public.scheduled_occurrences (transaction_id)
  WHERE transaction_id IS NOT NULL;
COMMENT ON TABLE public.scheduled_occurrences IS
  'One row per rule and date the engine handled or the person skipped. Written only by functions.';

ALTER TABLE public.scheduled_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scheduled_occurrences ENABLE ROW LEVEL SECURITY;

-- Reads only; every write goes through the functions below.
REVOKE ALL ON public.scheduled_transactions, public.scheduled_occurrences FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.scheduled_transactions, public.scheduled_occurrences TO authenticated;

CREATE POLICY scheduled_transactions_select_own ON public.scheduled_transactions
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY scheduled_occurrences_select_own ON public.scheduled_occurrences
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

CREATE TRIGGER trg_scheduled_transactions_set_updated_at
  BEFORE UPDATE ON public.scheduled_transactions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_scheduled_occurrences_set_updated_at
  BEFORE UPDATE ON public.scheduled_occurrences
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- A recorded movement the person deletes (from its detail, anywhere) leaves that day skipped, so
-- the engine does not create it again. The foreign key sets transaction_id to NULL first.
CREATE FUNCTION public.scheduled_occurrence_lost_movement()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.transaction_id IS NULL AND OLD.transaction_id IS NOT NULL AND NEW.status = 'recorded' THEN
    NEW.status := 'skipped';
    NEW.resolved_at := now();
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.scheduled_occurrence_lost_movement() FROM PUBLIC;

CREATE TRIGGER trg_scheduled_occurrences_lost_movement
  BEFORE UPDATE OF transaction_id ON public.scheduled_occurrences
  FOR EACH ROW EXECUTE FUNCTION public.scheduled_occurrence_lost_movement();

-- Archiving an account pauses its rules (the screen says why); reactivating it does not resume
-- them on its own. SECURITY DEFINER because archiving runs as the person, who cannot write rules.
CREATE FUNCTION public.scheduled_pause_for_archived_account()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF coalesce(OLD.is_active, true) AND NEW.is_active IS FALSE THEN
    UPDATE public.scheduled_transactions s
    SET paused_at = now(), pause_reason = 'account_archived'
    WHERE (s.account_id = NEW.id OR s.transfer_to_account_id = NEW.id)
      AND s.paused_at IS NULL AND s.ended_at IS NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.scheduled_pause_for_archived_account() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_accounts_pause_schedules
  AFTER UPDATE OF is_active ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.scheduled_pause_for_archived_account();

-- ---------------------------------------------------------------- dates
-- The dates a rule falls on between p_from and p_to. The single source of truth for every date the
-- screens show and the engine uses (the form's preview included), so web and mobile agree.
CREATE FUNCTION public.schedule_dates(
  p_frequency text, p_weekdays smallint[], p_month_day smallint,
  p_starts date, p_ends date, p_from date, p_to date
)
RETURNS SETOF date
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT g::date
  FROM generate_series(greatest(p_from, p_starts), least(p_to, coalesce(p_ends, p_to)), interval '1 day') g
  WHERE CASE p_frequency
    WHEN 'daily' THEN extract(isodow FROM g)::smallint = ANY (p_weekdays)
    WHEN 'weekly' THEN extract(isodow FROM g)::smallint = ANY (p_weekdays)
    WHEN 'monthly' THEN g::date = public.day_in_month(g::date, p_month_day)
    WHEN 'semimonthly' THEN extract(day FROM g) = 15
                         OR g::date = (date_trunc('month', g) + interval '1 month - 1 day')::date
    ELSE false
  END
  ORDER BY 1
$$;
REVOKE ALL ON FUNCTION public.schedule_dates(text, smallint[], smallint, date, date, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.schedule_dates(text, smallint[], smallint, date, date, date, date) TO authenticated;

-- Checks the repeat part of a rule (frequency, weekdays, month_day, starts_on, ends_on) and returns
-- it normalised. Raises ybank.schedule_invalid_rule with the field that is wrong.
CREATE FUNCTION public.schedule_rule_parts(p_rule jsonb)
RETURNS TABLE (frequency text, weekdays smallint[], month_day smallint, starts_on date, ends_on date)
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
  v_freq text := p_rule->>'frequency';
  v_days smallint[];
  v_month_day smallint;
  v_starts date;
  v_ends date;
BEGIN
  IF v_freq IS NULL OR v_freq NOT IN ('daily', 'weekly', 'semimonthly', 'monthly') THEN
    PERFORM public.app_error('ybank.schedule_invalid_rule', 'Elige cada cuánto se repite', jsonb_build_object('field', 'frequency'), 'check_violation');
  END IF;
  BEGIN
    v_starts := coalesce(nullif(p_rule->>'starts_on', '')::date, public.today_rd());
    v_ends := nullif(p_rule->>'ends_on', '')::date;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
    PERFORM public.app_error('ybank.schedule_invalid_rule', 'La fecha no es válida', jsonb_build_object('field', 'starts_on'), 'check_violation');
  END;
  IF v_ends IS NOT NULL AND v_ends < v_starts THEN
    PERFORM public.app_error('ybank.schedule_invalid_rule', 'La fecha final es antes del inicio', jsonb_build_object('field', 'ends_on'), 'check_violation');
  END IF;
  IF v_freq IN ('daily', 'weekly') THEN
    IF jsonb_typeof(p_rule->'weekdays') = 'array' THEN
      -- Every element must be a weekday 1..7; one that is not makes the whole list invalid.
      IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_rule->'weekdays') d WHERE d !~ '^[1-7]$') THEN
        SELECT array_agg(DISTINCT d::smallint ORDER BY d::smallint) INTO v_days
        FROM jsonb_array_elements_text(p_rule->'weekdays') d;
      END IF;
    ELSIF v_freq = 'daily' AND p_rule->'weekdays' IS NULL THEN
      v_days := ARRAY[1, 2, 3, 4, 5, 6, 7]::smallint[];
    END IF;
    IF v_days IS NULL OR cardinality(v_days) = 0 THEN
      PERFORM public.app_error('ybank.schedule_invalid_rule', 'Elige al menos un día', jsonb_build_object('field', 'weekdays'), 'check_violation');
    END IF;
  ELSIF v_freq = 'monthly' THEN
    IF coalesce(p_rule->>'month_day', '') !~ '^\d{1,2}$' OR (p_rule->>'month_day')::int NOT BETWEEN 1 AND 31 THEN
      PERFORM public.app_error('ybank.schedule_invalid_rule', 'Elige un día del mes entre 1 y 31', jsonb_build_object('field', 'month_day'), 'check_violation');
    END IF;
    v_month_day := (p_rule->>'month_day')::smallint;
  END IF;
  RETURN QUERY SELECT v_freq, v_days, v_month_day, v_starts, v_ends;
END $$;
REVOKE ALL ON FUNCTION public.schedule_rule_parts(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.schedule_rule_parts(jsonb) TO authenticated;

-- The next p_count dates of a rule that may not exist yet: what the + form shows while it is being
-- filled in. Counts from today, or from the start date when it is later. Looks a year and a bit
-- ahead at most.
CREATE FUNCTION public.schedule_next_dates(p_rule jsonb, p_count integer DEFAULT 5)
RETURNS SETOF date
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
  r record;
  v_from date := public.today_rd();
BEGIN
  SELECT * INTO r FROM public.schedule_rule_parts(p_rule);
  RETURN QUERY
  SELECT d FROM public.schedule_dates(r.frequency, r.weekdays, r.month_day, r.starts_on, r.ends_on,
                                      v_from, greatest(v_from, r.starts_on) + 400) d
  LIMIT greatest(1, least(coalesce(p_count, 5), 60));
END $$;
REVOKE ALL ON FUNCTION public.schedule_next_dates(jsonb, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.schedule_next_dates(jsonb, integer) TO authenticated;

-- ---------------------------------------------------------------- recording one occurrence
-- Records an occurrence's movement as the rule's owner, with the occurrence's id as the movement's
-- id (a second call returns the same movement). p_check_funds: the engine's own records refuse to
-- leave an account below zero or a card past its limit; what the person confirms is recorded like
-- any movement they type. Raises on any refusal; the caller decides what to do with it.
-- Internal: only the functions of this file call it.
CREATE FUNCTION public.scheduled_record(p_occurrence uuid, p_amount numeric, p_check_funds boolean)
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
BEGIN
  SELECT * INTO o FROM public.scheduled_occurrences WHERE id = p_occurrence FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.app_error('ybank.occurrence_not_found', 'No encontramos esa fecha programada', '{}'::jsonb, 'no_data_found');
  END IF;
  SELECT * INTO s FROM public.scheduled_transactions WHERE id = o.schedule_id;
  v_amount := round(coalesce(p_amount, s.amount), 2);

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
    'category_id', s.category_id,
    'description', s.description,
    'date', o.due_date,
    'payment_method', coalesce(s.payment_method::text, CASE WHEN s.type IN ('transfer', 'payment') THEN 'transfer' END),
    'tag_ids', to_jsonb(s.tag_ids)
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
      reason_code = NULL, reason_params = '{}'::jsonb, resolved_at = now()
  WHERE id = o.id;
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.scheduled_record(uuid, numeric, boolean) FROM PUBLIC, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the engine
-- Every day at 06:05 in Santo Domingo (pg_cron, 10:05 UTC). For each active rule, each date from
-- generate_from up to today that has no occurrence yet:
--   * today and 'auto': recorded, unless refused (no money, no rate…): then pending with the reason;
--   * today and 'ask': pending;
--   * an earlier date (the engine did not run that day): pending as missed_day, never recorded on
--     its own with an old date. Only the last 14 days are looked at.
-- p_today exists for the tests; the cron job calls it without arguments. Returns how many
-- occurrences it created.
CREATE FUNCTION public.scheduled_tick(p_today date DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_today date := coalesce(p_today, public.today_rd());
  s record;
  d date;
  v_occ uuid;
  v_created integer := 0;
  v_detail text;
  v_err jsonb;
BEGIN
  FOR s IN
    SELECT st.* FROM public.scheduled_transactions st
    JOIN public.accounts a ON a.id = st.account_id AND a.is_active IS NOT FALSE
    LEFT JOIN public.accounts b ON b.id = st.transfer_to_account_id
    WHERE st.paused_at IS NULL AND st.ended_at IS NULL
      AND st.generate_from <= v_today
      AND (st.transfer_to_account_id IS NULL OR b.is_active IS NOT FALSE)
    ORDER BY st.user_id, st.created_at
  LOOP
    FOR d IN
      SELECT x FROM public.schedule_dates(s.frequency, s.weekdays, s.month_day, s.starts_on, s.ends_on,
                                          greatest(s.generate_from, v_today - 14), v_today) x
    LOOP
      BEGIN
        INSERT INTO public.scheduled_occurrences (schedule_id, user_id, due_date, reason_code)
        VALUES (s.id, s.user_id, d, CASE WHEN d < v_today THEN 'missed_day' END)
        ON CONFLICT (schedule_id, due_date) DO NOTHING
        RETURNING id INTO v_occ;
        IF v_occ IS NULL THEN
          CONTINUE;
        END IF;
        v_created := v_created + 1;
        IF d = v_today AND s.mode = 'auto' THEN
          BEGIN
            PERFORM public.scheduled_record(v_occ, NULL, true);
          EXCEPTION WHEN OTHERS THEN
            GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
            BEGIN
              v_err := nullif(v_detail, '')::jsonb;
            EXCEPTION WHEN OTHERS THEN
              v_err := NULL;
            END;
            UPDATE public.scheduled_occurrences
            SET reason_code = coalesce(replace(v_err->>'code', 'ybank.', ''), 'unexpected_error'),
                reason_params = coalesce(v_err->'params', '{}'::jsonb)
            WHERE id = v_occ;
          END;
        END IF;
      EXCEPTION WHEN OTHERS THEN
        -- One broken rule must not stop everyone else's.
        RAISE WARNING 'scheduled_tick: rule % on %: %', s.id, d, SQLERRM;
      END;
    END LOOP;
  END LOOP;
  -- The engine's own work does not leave anyone's identity behind.
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN v_created;
END $$;
REVOKE ALL ON FUNCTION public.scheduled_tick(date) FROM PUBLIC, anon, authenticated, service_role;

SELECT cron.schedule('scheduled-transactions', '5 10 * * *', 'SELECT public.scheduled_tick()');

-- ---------------------------------------------------------------- the person's functions
-- The rule a caller may change: theirs, locked for the change.
CREATE FUNCTION public.schedule_owned(p_id uuid)
RETURNS public.scheduled_transactions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  s public.scheduled_transactions;
BEGIN
  IF auth.uid() IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  SELECT * INTO s FROM public.scheduled_transactions t WHERE t.id = p_id AND t.user_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.app_error('ybank.schedule_not_found', 'No encontramos esa programación', '{}'::jsonb, 'no_data_found');
  END IF;
  RETURN s;
END $$;
REVOKE ALL ON FUNCTION public.schedule_owned(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Create (with client_id) or edit (with id) a rule. Fields: type, account_id,
-- transfer_to_account_id, amount, category_id, description, tag_ids, payment_method, mode,
-- frequency, weekdays, month_day, starts_on, ends_on.
--   * mode defaults to 'ask', or 'auto' when the account is cash (owner's decision, 2026-12-15).
--   * Create: the movement the person is typing is today's, when today is one of the rule's dates:
--     it is recorded now, in the same transaction (if it is refused, nothing is saved). Earlier
--     dates are never filled in.
--   * Edit: changes what comes next only; what was recorded stays as it is.
-- Returns the rule's id.
CREATE FUNCTION public.save_schedule(p_rule jsonb)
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
       tag_ids, payment_method, mode, frequency, weekdays, month_day, starts_on, ends_on, generate_from)
    VALUES
      (v_user, v_client, v_type, v_account, v_dest, v_amount, v_category, v_description,
       v_tags, v_payment, v_mode, r.frequency, r.weekdays, r.month_day, r.starts_on, r.ends_on,
       greatest(r.starts_on, v_today))
    RETURNING id INTO v_id;

    -- Today's movement, the one being typed.
    IF EXISTS (SELECT 1 FROM public.schedule_dates(r.frequency, r.weekdays, r.month_day, r.starts_on, r.ends_on, v_today, v_today)) THEN
      INSERT INTO public.scheduled_occurrences (schedule_id, user_id, due_date)
      VALUES (v_id, v_user, v_today)
      RETURNING id INTO v_occ;
      PERFORM public.scheduled_record(v_occ, NULL, false);
    END IF;
  ELSE
    UPDATE public.scheduled_transactions SET
      type = v_type, account_id = v_account, transfer_to_account_id = v_dest, amount = v_amount,
      category_id = v_category, description = v_description, tag_ids = v_tags, payment_method = v_payment,
      mode = v_mode, frequency = r.frequency, weekdays = r.weekdays, month_day = r.month_day,
      starts_on = r.starts_on, ends_on = r.ends_on,
      generate_from = greatest(generate_from, v_today)
    WHERE id = v_id;
  END IF;
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.save_schedule(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_schedule(jsonb) TO authenticated;

-- Pause (true) or resume (false). Resuming never fills in the paused days: the engine starts again
-- from today.
CREATE FUNCTION public.pause_schedule(p_id uuid, p_paused boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  s public.scheduled_transactions := public.schedule_owned(p_id);
BEGIN
  IF s.ended_at IS NOT NULL THEN
    PERFORM public.app_error('ybank.schedule_ended', 'Esta programación ya terminó', '{}'::jsonb, 'check_violation');
  END IF;
  IF p_paused AND s.paused_at IS NULL THEN
    UPDATE public.scheduled_transactions SET paused_at = now(), pause_reason = 'by_user' WHERE id = p_id;
  ELSIF NOT p_paused AND s.paused_at IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = s.account_id AND a.is_active IS NOT FALSE)
       OR EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = s.transfer_to_account_id AND a.is_active IS FALSE) THEN
      PERFORM public.app_error('ybank.schedule_account_inactive', 'La cuenta de esta programación está archivada', '{}'::jsonb, 'check_violation');
    END IF;
    UPDATE public.scheduled_transactions
    SET paused_at = NULL, pause_reason = NULL, generate_from = greatest(generate_from, public.today_rd())
    WHERE id = p_id;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.pause_schedule(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pause_schedule(uuid, boolean) TO authenticated;

-- End (true) a rule, or bring it back (false, the screen's "Deshacer"). Its past movements stay;
-- what was still pending stays pending, to confirm or skip.
CREATE FUNCTION public.end_schedule(p_id uuid, p_ended boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  s public.scheduled_transactions := public.schedule_owned(p_id);
BEGIN
  IF p_ended AND s.ended_at IS NULL THEN
    UPDATE public.scheduled_transactions SET ended_at = now() WHERE id = p_id;
  ELSIF NOT p_ended AND s.ended_at IS NOT NULL THEN
    UPDATE public.scheduled_transactions
    SET ended_at = NULL, generate_from = greatest(generate_from, public.today_rd())
    WHERE id = p_id;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.end_schedule(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.end_schedule(uuid, boolean) TO authenticated;

-- Skip one date of a rule (a future one, or one that is waiting). A recorded one is undone by
-- deleting its movement, which also leaves it skipped.
CREATE FUNCTION public.skip_occurrence(p_schedule uuid, p_date date)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  s public.scheduled_transactions := public.schedule_owned(p_schedule);
  o public.scheduled_occurrences;
BEGIN
  SELECT * INTO o FROM public.scheduled_occurrences x WHERE x.schedule_id = s.id AND x.due_date = p_date FOR UPDATE;
  IF FOUND THEN
    IF o.status = 'recorded' THEN
      PERFORM public.app_error('ybank.occurrence_recorded', 'Ese día ya se anotó: bórralo desde el movimiento', '{}'::jsonb, 'check_violation');
    END IF;
    UPDATE public.scheduled_occurrences SET status = 'skipped', resolved_at = now() WHERE id = o.id AND status <> 'skipped';
    RETURN o.id;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.schedule_dates(s.frequency, s.weekdays, s.month_day, s.starts_on, s.ends_on, p_date, p_date)) THEN
    PERFORM public.app_error('ybank.occurrence_not_found', 'Esa fecha no le toca a esta programación', '{}'::jsonb, 'no_data_found');
  END IF;
  INSERT INTO public.scheduled_occurrences (schedule_id, user_id, due_date, status, resolved_at)
  VALUES (s.id, s.user_id, p_date, 'skipped', now())
  RETURNING id INTO o.id;
  RETURN o.id;
END $$;
REVOKE ALL ON FUNCTION public.skip_occurrence(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.skip_occurrence(uuid, date) TO authenticated;

-- Undo a skip. A future date goes back to the plan; today or an earlier date comes back as pending,
-- for the person to confirm (the engine does not record an old date on its own).
CREATE FUNCTION public.unskip_occurrence(p_schedule uuid, p_date date)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  s public.scheduled_transactions := public.schedule_owned(p_schedule);
BEGIN
  IF p_date > public.today_rd() THEN
    DELETE FROM public.scheduled_occurrences x
    WHERE x.schedule_id = s.id AND x.due_date = p_date AND x.status = 'skipped' AND x.transaction_id IS NULL;
  ELSE
    UPDATE public.scheduled_occurrences x
    SET status = 'pending', resolved_at = NULL, reason_code = NULL, reason_params = '{}'::jsonb
    WHERE x.schedule_id = s.id AND x.due_date = p_date AND x.status = 'skipped' AND x.transaction_id IS NULL;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.unskip_occurrence(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unskip_occurrence(uuid, date) TO authenticated;

-- Confirm a pending date: records its movement, with p_amount when the person changed it (the rule
-- keeps its own amount). A second call returns the same movement. Returns the movement's id.
CREATE FUNCTION public.confirm_occurrence(p_occurrence uuid, p_amount numeric DEFAULT NULL)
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
  RETURN public.scheduled_record(o.id, p_amount, false);
END $$;
REVOKE ALL ON FUNCTION public.confirm_occurrence(uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_occurrence(uuid, numeric) TO authenticated;

-- Undo a confirmation (the screen's "Deshacer"): deletes the movement, the balance goes back, and
-- the date waits again as pending.
CREATE FUNCTION public.undo_occurrence(p_occurrence uuid)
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
  -- The movement belongs to the caller (same owner as the occurrence); delete_transaction moves
  -- the balance back through the usual trigger.
  PERFORM public.delete_transaction(o.transaction_id);
  UPDATE public.scheduled_occurrences
  SET status = 'pending', transaction_id = NULL, amount = NULL, resolved_at = NULL,
      reason_code = NULL, reason_params = '{}'::jsonb
  WHERE id = o.id;
END $$;
REVOKE ALL ON FUNCTION public.undo_occurrence(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.undo_occurrence(uuid) TO authenticated;

-- What comes between two dates, for "Esta semana viene", Programados and the account's strip.
-- One row per rule and date: 'planned' (nothing happened yet), 'pending', 'recorded' or 'skipped'.
-- Paused and ended rules plan nothing, but what they left pending still shows. Never counted in
-- any balance. At most 400 days at a time.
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
  reason_params jsonb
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
         o.reason_code, coalesce(o.reason_params, '{}'::jsonb)
  FROM keys k
  JOIN public.scheduled_transactions st ON st.id = k.schedule_id
  JOIN public.accounts a ON a.id = st.account_id
  LEFT JOIN public.scheduled_occurrences o ON o.schedule_id = k.schedule_id AND o.due_date = k.due_date
  ORDER BY k.due_date, st.created_at;
END $$;
REVOKE ALL ON FUNCTION public.upcoming_scheduled(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upcoming_scheduled(date, date) TO authenticated;

-- ---------------------------------------------------------------- data version
-- The screens refresh when this changes: the 06:05 engine and a confirmation elsewhere included.
CREATE OR REPLACE FUNCTION public.my_data_version()
RETURNS timestamptz
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT greatest(
    (SELECT max(a.updated_at) FROM public.accounts a WHERE a.user_id = auth.uid()),
    (SELECT max(t.updated_at) FROM public.transactions t WHERE t.user_id = auth.uid()),
    (SELECT max(e.received_at) FROM public.inbound_emails e WHERE e.user_id = auth.uid()),
    (SELECT max(e.processed_at) FROM public.inbound_emails e WHERE e.user_id = auth.uid() AND e.processed_at IS NOT NULL),
    (SELECT max(s.updated_at) FROM public.scheduled_transactions s WHERE s.user_id = auth.uid()),
    (SELECT max(o.updated_at) FROM public.scheduled_occurrences o WHERE o.user_id = auth.uid())
  )
$$;
