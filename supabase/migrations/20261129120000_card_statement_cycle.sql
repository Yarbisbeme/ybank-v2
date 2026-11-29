-- T2 (docs/arquitectura/09): the card's statement cycle — cutoff, due date, statement balance,
-- what is left to pay and the minimum payment, per currency.
--
--   * Cutoff day: accounts.cutoff_day (exists). Due day: accounts.payoff_day (existed, unused):
--     the owner's bank uses the same day every month (doc 09 §8).
--   * Statement balance: what was owed at the last cutoff. Computed from the history (current
--     balance minus the movements dated after the cutoff) unless the user recorded the bank's
--     figure for that cutoff, which wins.
--   * Left to pay: statement balance minus payments received since the cutoff.
--   * Minimum payment: only the bank knows it (each bank computes it its own way), so it is
--     recorded per cutoff in card_statements (by hand now, from the bank's email later, doc 06).
-- For a dual-currency card everything is reported for both sides; pass either account.

CREATE TABLE public.card_statements (
  id                          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                     uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  card_id                     uuid NOT NULL REFERENCES public.accounts (id) ON DELETE CASCADE,  -- the primary account
  cutoff_date                 date NOT NULL,
  statement_balance_primary   numeric CHECK (statement_balance_primary >= 0),
  statement_balance_secondary numeric CHECK (statement_balance_secondary >= 0),
  minimum_payment_primary     numeric CHECK (minimum_payment_primary >= 0),
  minimum_payment_secondary   numeric CHECK (minimum_payment_secondary >= 0),
  source                      text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'bank_email')),
  created_at                  timestamptz NOT NULL DEFAULT now(),
  updated_at                  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (card_id, cutoff_date)
);

COMMENT ON TABLE public.card_statements IS
  'Figures from the bank''s statement that the app cannot compute (minimum payment) or that override the computed ones (statement balance).';

-- RLS is enabled automatically (ensure_rls). Owner only.
CREATE POLICY card_statements_owner_all ON public.card_statements FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()) AND EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = card_id AND a.user_id = (SELECT auth.uid())));

CREATE TRIGGER trg_card_statements_set_updated_at BEFORE UPDATE ON public.card_statements
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ---------------------------------------------------------------- dates
-- The given day in the month of p_ref, clamped to the month's length (day 31 in February -> 28/29).
CREATE FUNCTION public.day_in_month(p_ref date, p_day integer) RETURNS date
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT make_date(extract(year FROM p_ref)::int, extract(month FROM p_ref)::int,
                   least(p_day, extract(day FROM (date_trunc('month', p_ref) + interval '1 month - 1 day'))::int))
$$;

-- ---------------------------------------------------------------- balance at a date
-- Balance of one account at the end of p_date: current balance minus the effect of later movements
-- (same rules as the balance trigger and account_balance_check).
CREATE FUNCTION public.account_balance_at(p_account_id uuid, p_date date) RETURNS numeric
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT a.current_balance
    - coalesce((SELECT sum(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END)
                FROM public.transactions t WHERE t.account_id = a.id AND t.date > p_date), 0)
    - coalesce((SELECT sum(coalesce(t.target_amount, t.amount))
                FROM public.transactions t
                WHERE t.transfer_to_account_id = a.id AND t.type IN ('transfer', 'payment') AND t.date > p_date), 0)
  FROM public.accounts a WHERE a.id = p_account_id
$$;

-- Payments received by a card account after p_date (transfers and payments into it).
CREATE FUNCTION public.card_payments_since(p_account_id uuid, p_date date) RETURNS numeric
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT coalesce(sum(coalesce(t.target_amount, t.amount)), 0)
  FROM public.transactions t
  WHERE t.transfer_to_account_id = p_account_id AND t.type IN ('transfer', 'payment') AND t.date > p_date
$$;

-- ---------------------------------------------------------------- the cycle
CREATE FUNCTION public.credit_card_cycle(p_card_id uuid, p_today date DEFAULT NULL)
RETURNS TABLE (
  primary_id                   uuid,
  secondary_id                 uuid,
  last_cutoff                  date,
  next_cutoff                  date,
  due_date                     date,
  days_to_due                  integer,
  statement_balance_primary    numeric,
  statement_balance_secondary  numeric,
  statement_source             text,     -- 'bank' when recorded from the statement, else 'computed'
  paid_primary                 numeric,  -- payments received since the cutoff
  paid_secondary               numeric,
  pending_primary              numeric,  -- left to pay of the statement balance
  pending_secondary            numeric,
  minimum_payment_primary      numeric,  -- NULL until recorded
  minimum_payment_secondary    numeric,
  minimum_pending_primary      numeric,
  minimum_pending_secondary    numeric
)
LANGUAGE plpgsql STABLE
SET search_path = ''
AS $$
DECLARE
  v_today date := coalesce(p_today, public.today_rd());
  v_p public.accounts%ROWTYPE;
  v_s public.accounts%ROWTYPE;
  v_cut date;
  v_next date;
  v_due date;
  v_st public.card_statements%ROWTYPE;
  v_bal_p numeric;
  v_bal_s numeric;
BEGIN
  SELECT p.* INTO v_p FROM public.accounts a JOIN public.accounts p ON p.id = coalesce(a.linked_card_id, a.id) WHERE a.id = p_card_id;
  IF NOT FOUND OR v_p.type <> 'credit_card' THEN
    RETURN;
  END IF;
  SELECT * INTO v_s FROM public.accounts WHERE linked_card_id = v_p.id LIMIT 1;

  primary_id := v_p.id;
  secondary_id := v_s.id;
  IF v_p.cutoff_day IS NULL THEN
    RETURN NEXT;  -- no cycle without a cutoff day
    RETURN;
  END IF;

  v_cut := public.day_in_month(v_today, v_p.cutoff_day);
  IF v_cut > v_today THEN
    v_cut := public.day_in_month((v_today - interval '1 month')::date, v_p.cutoff_day);
  END IF;
  v_next := public.day_in_month((v_cut + interval '1 month')::date, v_p.cutoff_day);
  IF v_p.payoff_day IS NOT NULL THEN
    v_due := public.day_in_month(v_cut, v_p.payoff_day);
    IF v_due <= v_cut THEN
      v_due := public.day_in_month((v_cut + interval '1 month')::date, v_p.payoff_day);
    END IF;
  END IF;

  last_cutoff := v_cut;
  next_cutoff := v_next;
  due_date := v_due;
  days_to_due := CASE WHEN v_due IS NOT NULL THEN v_due - v_today END;

  SELECT * INTO v_st FROM public.card_statements WHERE card_id = v_p.id AND cutoff_date = v_cut;

  v_bal_p := public.account_balance_at(v_p.id, v_cut);
  statement_balance_primary := coalesce(v_st.statement_balance_primary, greatest(0, -v_bal_p));
  paid_primary := public.card_payments_since(v_p.id, v_cut);
  pending_primary := greatest(0, statement_balance_primary - paid_primary);
  minimum_payment_primary := v_st.minimum_payment_primary;
  minimum_pending_primary := CASE WHEN v_st.minimum_payment_primary IS NOT NULL THEN greatest(0, v_st.minimum_payment_primary - paid_primary) END;

  IF v_s.id IS NOT NULL THEN
    v_bal_s := public.account_balance_at(v_s.id, v_cut);
    statement_balance_secondary := coalesce(v_st.statement_balance_secondary, greatest(0, -v_bal_s));
    paid_secondary := public.card_payments_since(v_s.id, v_cut);
    pending_secondary := greatest(0, statement_balance_secondary - paid_secondary);
    minimum_payment_secondary := v_st.minimum_payment_secondary;
    minimum_pending_secondary := CASE WHEN v_st.minimum_payment_secondary IS NOT NULL THEN greatest(0, v_st.minimum_payment_secondary - paid_secondary) END;
  END IF;

  statement_source := CASE WHEN v_st.statement_balance_primary IS NOT NULL OR v_st.statement_balance_secondary IS NOT NULL THEN 'bank' ELSE 'computed' END;
  RETURN NEXT;
END $$;

-- ---------------------------------------------------------------- record the statement
-- p: card_id (either side), cutoff_date (defaults to the last cutoff), and any of
-- statement_balance_primary/secondary, minimum_payment_primary/secondary. Upsert per cutoff.
CREATE FUNCTION public.record_card_statement(p jsonb)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_card uuid;
  v_cut date;
  v_id uuid;
BEGIN
  SELECT coalesce(a.linked_card_id, a.id) INTO v_card FROM public.accounts a
  WHERE a.id = nullif(p->>'card_id', '')::uuid AND a.type = 'credit_card';
  IF v_card IS NULL THEN
    RAISE EXCEPTION 'Tarjeta no encontrada' USING ERRCODE = 'no_data_found';
  END IF;
  v_cut := coalesce(nullif(p->>'cutoff_date', '')::date, (SELECT last_cutoff FROM public.credit_card_cycle(v_card)));
  IF v_cut IS NULL THEN
    RAISE EXCEPTION 'La tarjeta no tiene día de corte' USING ERRCODE = 'check_violation';
  END IF;

  INSERT INTO public.card_statements AS cs
    (user_id, card_id, cutoff_date, statement_balance_primary, statement_balance_secondary,
     minimum_payment_primary, minimum_payment_secondary, source)
  VALUES
    (auth.uid(), v_card, v_cut,
     nullif(p->>'statement_balance_primary', '')::numeric, nullif(p->>'statement_balance_secondary', '')::numeric,
     nullif(p->>'minimum_payment_primary', '')::numeric, nullif(p->>'minimum_payment_secondary', '')::numeric,
     coalesce(nullif(p->>'source', ''), 'manual'))
  ON CONFLICT (card_id, cutoff_date) DO UPDATE SET
    statement_balance_primary   = coalesce(EXCLUDED.statement_balance_primary, cs.statement_balance_primary),
    statement_balance_secondary = coalesce(EXCLUDED.statement_balance_secondary, cs.statement_balance_secondary),
    minimum_payment_primary     = coalesce(EXCLUDED.minimum_payment_primary, cs.minimum_payment_primary),
    minimum_payment_secondary   = coalesce(EXCLUDED.minimum_payment_secondary, cs.minimum_payment_secondary),
    source = EXCLUDED.source
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

REVOKE ALL ON FUNCTION public.credit_card_cycle(uuid, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_card_statement(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.account_balance_at(uuid, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.card_payments_since(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.credit_card_cycle(uuid, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_card_statement(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.account_balance_at(uuid, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.card_payments_since(uuid, date) TO authenticated;

-- Read-only diagnostics on hosted projects (these only read).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_read_only_user') THEN
    GRANT EXECUTE ON FUNCTION public.credit_card_cycle(uuid, date) TO supabase_read_only_user;
    GRANT EXECUTE ON FUNCTION public.credit_card_summary(uuid, numeric) TO supabase_read_only_user;
    GRANT EXECUTE ON FUNCTION public.account_balance_at(uuid, date) TO supabase_read_only_user;
    GRANT EXECUTE ON FUNCTION public.card_payments_since(uuid, date) TO supabase_read_only_user;
  END IF;
END $$;
