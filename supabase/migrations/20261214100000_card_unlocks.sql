-- Card finishes earned by achievements (plan step 8, owner's decision 2026-12-14).
--
-- Matte is always available. Metal is earned by finishing "Primeros pasos" for real (the four
-- steps done with data; a step ticked by hand does not count). Holographic is earned by meeting
-- the monthly savings goal in a closed month. A free colour (any hex, not only the 12 of the
-- palette) is earned by leaving "Por revisar" empty after 20 movements arrived by email.
--
-- What was earned is kept in profiles.card_unlocks (key -> when it was earned), so an achievement
-- is not lost if the data changes later (for example, the person raises the goal). Only
-- refresh_card_unlocks() writes it; a client cannot award itself a finish.
--
-- Also month_savings(): income minus spending of a month against the goal, for the savings line on
-- the home screen (plan step 7) and for the holographic check.

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS card_unlocks jsonb NOT NULL DEFAULT '{}'::jsonb;
COMMENT ON COLUMN public.profiles.card_unlocks IS
  'Card finishes earned by achievements: {"metal"|"holo"|"free_color": earned_at}. Written only by refresh_card_unlocks().';

-- ---------------------------------------------------------------- guard
CREATE FUNCTION public.guard_card_unlocks() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.card_unlocks := '{}'::jsonb;
    ELSIF NEW.card_unlocks IS DISTINCT FROM OLD.card_unlocks THEN
      PERFORM public.app_error('ybank.card_unlocks_readonly', 'Los acabados se ganan con logros', '{}'::jsonb, 'insufficient_privilege');
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_profiles_guard_card_unlocks
  BEFORE INSERT OR UPDATE OF card_unlocks ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_card_unlocks();

-- ---------------------------------------------------------------- month savings
-- Income minus spending of one month (the current one by default), in the person's currency.
-- Spending is expenses plus transfers that leave YBank; transfers between own accounts, card
-- payments and balance adjustments are not income or spending. Amounts in the other currency are
-- converted with today's market rate; with no recent rate the totals are NULL (not comparable).
CREATE FUNCTION public.month_savings(p_month date DEFAULT NULL)
RETURNS TABLE (month date, currency text, income numeric, spent numeric, saved numeric, goal numeric)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH me AS (
    SELECT p.id, p.currency_preference::text AS cur, coalesce(p.monthly_savings_goal, 0) AS goal
    FROM public.profiles p
    WHERE p.id = auth.uid()
  ),
  bounds AS (
    SELECT date_trunc('month', coalesce(p_month, public.today_rd()))::date AS m_from
  ),
  fx AS (
    SELECT (SELECT r.rate FROM public.market_rate() r) AS rate
  ),
  per_currency AS (
    SELECT a.currency::text AS cur,
           coalesce(sum(t.amount) FILTER (WHERE t.type = 'income'), 0) AS income,
           coalesce(sum(t.amount) FILTER (
             WHERE t.type = 'expense' OR (t.type = 'transfer' AND t.transfer_to_account_id IS NULL)), 0) AS spent
    FROM public.transactions t
    JOIN public.accounts a ON a.id = t.account_id
    JOIN me ON me.id = t.user_id
    CROSS JOIN bounds b
    WHERE t.date >= b.m_from
      AND t.date < (b.m_from + interval '1 month')::date
      AND NOT t.is_balance_adjustment
    GROUP BY a.currency
  ),
  converted AS (
    SELECT
      sum(CASE WHEN pc.cur = me.cur THEN pc.income
               WHEN me.cur = 'DOP' THEN pc.income * fx.rate
               ELSE pc.income / nullif(fx.rate, 0) END) AS income,
      sum(CASE WHEN pc.cur = me.cur THEN pc.spent
               WHEN me.cur = 'DOP' THEN pc.spent * fx.rate
               ELSE pc.spent / nullif(fx.rate, 0) END) AS spent,
      coalesce(bool_or(pc.cur <> me.cur AND coalesce(fx.rate, 0) = 0 AND (pc.income <> 0 OR pc.spent <> 0)), false) AS missing_rate
    FROM per_currency pc
    CROSS JOIN me
    CROSS JOIN fx
  )
  SELECT
    b.m_from,
    me.cur,
    CASE WHEN c.missing_rate THEN NULL ELSE round(coalesce(c.income, 0), 2) END,
    CASE WHEN c.missing_rate THEN NULL ELSE round(coalesce(c.spent, 0), 2) END,
    CASE WHEN c.missing_rate THEN NULL ELSE round(coalesce(c.income, 0) - coalesce(c.spent, 0), 2) END,
    me.goal
  FROM me
  CROSS JOIN bounds b
  CROSS JOIN converted c
$$;
REVOKE ALL ON FUNCTION public.month_savings(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.month_savings(date) TO authenticated;

-- ---------------------------------------------------------------- refresh
-- Checks every achievement, stores the ones newly met (with when) and returns what is earned plus
-- the progress the designer shows next to a locked finish. Earned finishes are never taken back.
CREATE FUNCTION public.refresh_card_unlocks()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_old jsonb;
  v_new jsonb;
  v_steps integer;
  v_goal numeric;
  v_goal_met boolean;
  v_email_moves integer;
  v_pending integer;
  v_now text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
BEGIN
  IF v_uid IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;

  SELECT p.card_unlocks, coalesce(p.monthly_savings_goal, 0)
  INTO v_old, v_goal
  FROM public.profiles p
  WHERE p.id = v_uid;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('unlocked', '{}'::jsonb, 'progress', '{}'::jsonb);
  END IF;
  v_old := coalesce(v_old, '{}'::jsonb);

  -- Metal: the four "Primeros pasos" done for real (ticks by hand do not count).
  SELECT g.emails::int + g.statement::int + g.move::int + g.style::int
  INTO v_steps
  FROM public.getting_started_progress() g;
  v_steps := coalesce(v_steps, 0);

  -- Holographic: a closed month of the last twelve where saving reached the goal.
  v_goal_met := v_goal > 0 AND EXISTS (
    SELECT 1
    FROM generate_series(
           (date_trunc('month', public.today_rd()) - interval '12 months')::date,
           (date_trunc('month', public.today_rd()) - interval '1 month')::date,
           interval '1 month') AS m(d)
    CROSS JOIN LATERAL public.month_savings(m.d::date) s
    WHERE s.saved IS NOT NULL AND s.saved >= v_goal);

  -- Free colour: "Por revisar" empty after 20 movements that arrived by email.
  SELECT count(*) INTO v_email_moves
  FROM public.transactions t
  WHERE t.user_id = v_uid AND t.origin IN ('email_auto', 'email_reviewed');
  SELECT count(*) INTO v_pending
  FROM public.inbound_emails e
  WHERE e.user_id = v_uid AND e.status IN ('needs_review', 'unknown_template', 'failed');

  v_new := v_old;
  IF v_steps >= 4 AND NOT v_new ? 'metal' THEN
    v_new := v_new || jsonb_build_object('metal', v_now);
  END IF;
  IF v_goal_met AND NOT v_new ? 'holo' THEN
    v_new := v_new || jsonb_build_object('holo', v_now);
  END IF;
  IF v_email_moves >= 20 AND v_pending = 0 AND NOT v_new ? 'free_color' THEN
    v_new := v_new || jsonb_build_object('free_color', v_now);
  END IF;

  IF v_new IS DISTINCT FROM v_old THEN
    UPDATE public.profiles SET card_unlocks = v_new WHERE id = v_uid;
  END IF;

  RETURN jsonb_build_object(
    'unlocked', v_new,
    'progress', jsonb_build_object(
      'steps', v_steps,
      'steps_total', 4,
      'goal_set', v_goal > 0,
      'email_movements', least(v_email_moves, 20),
      'email_movements_needed', 20,
      'pending_review', v_pending));
END $$;
REVOKE ALL ON FUNCTION public.refresh_card_unlocks() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.refresh_card_unlocks() TO authenticated;
