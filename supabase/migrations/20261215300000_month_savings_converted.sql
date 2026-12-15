-- month_savings() says whether it converted the other currency (UI/UX audit, "verdad de los datos",
-- scenarios approved by the owner on 2026-12-15). Inicio's savings line added dollars at today's
-- market rate without saying so; with this flag it shows "≈" like the total does. Same figures as
-- before: only the new column is added.
--
-- A new column changes the return type, which CREATE OR REPLACE cannot do: the function is dropped
-- and created again in this migration's transaction, with its grants. refresh_card_unlocks() calls
-- it by name at run time (plpgsql), so it needs no change.

DROP FUNCTION public.month_savings(date);

-- Income minus spending of one month (the current one by default), in the person's currency.
-- Spending is expenses plus transfers that leave YBank; transfers between own accounts, card
-- payments and balance adjustments are not income or spending. Amounts in the other currency are
-- converted with today's market rate; with no recent rate the totals are NULL (not comparable).
-- converted: true when amounts in the other currency were converted (the figure is approximate).
CREATE FUNCTION public.month_savings(p_month date DEFAULT NULL)
RETURNS TABLE (month date, currency text, income numeric, spent numeric, saved numeric, goal numeric, converted boolean)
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
      coalesce(bool_or(pc.cur <> me.cur AND coalesce(fx.rate, 0) = 0 AND (pc.income <> 0 OR pc.spent <> 0)), false) AS missing_rate,
      coalesce(bool_or(pc.cur <> me.cur AND coalesce(fx.rate, 0) > 0 AND (pc.income <> 0 OR pc.spent <> 0)), false) AS converted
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
    me.goal,
    coalesce(c.converted, false) AND NOT coalesce(c.missing_rate, false)
  FROM me
  CROSS JOIN bounds b
  CROSS JOIN converted c
$$;
REVOKE ALL ON FUNCTION public.month_savings(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.month_savings(date) TO authenticated;
