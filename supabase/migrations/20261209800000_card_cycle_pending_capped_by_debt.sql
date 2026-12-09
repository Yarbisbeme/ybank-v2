-- What is left of a card's statement never exceeds what the card owes today (owner, 2026-12-09;
-- doc 09 "Lo pendiente del corte", L1-L5).
--
-- Staging, 2026-12-09: a dual LAFISE card paid off (owes 0 in both currencies) showed "venció hace
-- 2 días". It was added after its last cutoff and the bank's balance was recorded only in pesos,
-- so the dollar side's pending was unknown (20261209700000) and the passed due date made it
-- overdue. Owing nothing, nothing can be left of any statement. Now, per side: owing 0 on the day
-- asked, pending is 0 (also when the statement is unknown); otherwise it is capped at that debt.
-- The minimum left is capped the same way. Same as the live definition otherwise.

CREATE OR REPLACE FUNCTION public.credit_card_cycle(p_card_id uuid, p_today date DEFAULT NULL::date)
 RETURNS TABLE(primary_id uuid, secondary_id uuid, last_cutoff date, next_cutoff date, due_date date, days_to_due integer, statement_balance_primary numeric, statement_balance_secondary numeric, statement_source text, paid_primary numeric, paid_secondary numeric, pending_primary numeric, pending_secondary numeric, minimum_payment_primary numeric, minimum_payment_secondary numeric, minimum_pending_primary numeric, minimum_pending_secondary numeric)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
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
  -- The card's history starts after its last cutoff: what it owed that day is unknown.
  v_unknown boolean;
  -- What each side owes on the day asked: nothing can be left of a statement beyond it.
  v_debt_p numeric;
  v_debt_s numeric;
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
  v_unknown := coalesce(v_p.history_from, (v_p.created_at AT TIME ZONE 'America/Santo_Domingo')::date) > v_cut;

  v_bal_p := public.account_balance_at(v_p.id, v_cut);
  -- The bank's balance rules; otherwise the history, unless it starts after the cutoff (never the
  -- debt the card was added with, which may hold purchases made after the cutoff).
  statement_balance_primary := coalesce(v_st.statement_balance_primary, CASE WHEN NOT v_unknown THEN greatest(0, -v_bal_p) END);
  -- Paid since the cutoff: payments, and credits on the card itself (refunds, cashback), never a
  -- balance adjustment.
  paid_primary := public.card_payments_since(v_p.id, v_cut)
    + (SELECT coalesce(sum(t.amount), 0) FROM public.transactions t
       WHERE t.account_id = v_p.id AND t.type = 'income' AND t.date > v_cut AND NOT coalesce(t.is_balance_adjustment, false));
  -- Unknown stays unknown (greatest() would turn NULL into 0, which reads as "nothing left").
  v_debt_p := greatest(0, -public.account_balance_at(v_p.id, v_today));
  -- Never more than what is owed today; owing nothing, nothing is left even if the statement is
  -- unknown (a false "vencido" on a card paid off, staging 2026-12-09).
  pending_primary := CASE
    WHEN v_debt_p = 0 THEN 0
    WHEN statement_balance_primary IS NOT NULL THEN least(greatest(0, statement_balance_primary - paid_primary), v_debt_p) END;
  minimum_payment_primary := v_st.minimum_payment_primary;
  minimum_pending_primary := CASE WHEN v_st.minimum_payment_primary IS NOT NULL THEN least(greatest(0, v_st.minimum_payment_primary - paid_primary), v_debt_p) END;

  IF v_s.id IS NOT NULL THEN
    v_bal_s := public.account_balance_at(v_s.id, v_cut);
    statement_balance_secondary := coalesce(v_st.statement_balance_secondary, CASE WHEN NOT v_unknown THEN greatest(0, -v_bal_s) END);
    paid_secondary := public.card_payments_since(v_s.id, v_cut)
      + (SELECT coalesce(sum(t.amount), 0) FROM public.transactions t
         WHERE t.account_id = v_s.id AND t.type = 'income' AND t.date > v_cut AND NOT coalesce(t.is_balance_adjustment, false));
    v_debt_s := greatest(0, -public.account_balance_at(v_s.id, v_today));
    pending_secondary := CASE
      WHEN v_debt_s = 0 THEN 0
      WHEN statement_balance_secondary IS NOT NULL THEN least(greatest(0, statement_balance_secondary - paid_secondary), v_debt_s) END;
    minimum_payment_secondary := v_st.minimum_payment_secondary;
    minimum_pending_secondary := CASE WHEN v_st.minimum_payment_secondary IS NOT NULL THEN least(greatest(0, v_st.minimum_payment_secondary - paid_secondary), v_debt_s) END;
  END IF;

  statement_source := CASE
    WHEN v_st.statement_balance_primary IS NOT NULL OR v_st.statement_balance_secondary IS NOT NULL THEN 'bank'
    WHEN v_unknown THEN 'unknown'
    ELSE 'computed' END;
  RETURN NEXT;
END $function$;
