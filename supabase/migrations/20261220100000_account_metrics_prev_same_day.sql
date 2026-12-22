-- account_month_metrics() adds prev_same_day_spend: what the account spent last month up to
-- today's day (owner approved the Cuentas month block on 2026-12-19: "A esta fecha de noviembre
-- llevabas…" and the mark on the month's bar, as Inicio already shows for all accounts).
-- Spending is counted as month_spend counts it (the account's own expenses, no adjustments).
-- For a past month (p_month) it is the whole previous month, like prev_month_spend.
--
-- A new column changes the return type, which CREATE OR REPLACE cannot do: the function is dropped
-- and created again in this migration's transaction, with its grants. Every other column keeps its
-- name, order and meaning; the new one goes last.
DROP FUNCTION public.account_month_metrics(uuid, date);

-- Monthly metrics of one account, computed over all of its movements (see 20261128140000).
CREATE FUNCTION public.account_month_metrics(p_account_id uuid, p_month date DEFAULT NULL)
RETURNS TABLE (
  month_start           date,
  month_spend           numeric,
  month_count           integer,
  month_income          numeric,
  month_inflow          numeric,
  month_outflow         numeric,
  prev_month_spend      numeric,
  uncategorized_count   integer,
  first_uncategorized_id uuid,
  last_description      text,
  last_date             date,
  prev_same_day_spend   numeric
)
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  WITH bounds AS (
    SELECT date_trunc('month', coalesce(p_month, public.today_rd()))::date AS m0
  ),
  b AS (
    SELECT m0, (m0 + interval '1 month')::date AS m1, (m0 - interval '1 month')::date AS p0,
           -- Last day of the previous month that counts for "a esta fecha": today's day, clamped to
           -- that month's length, for the current month; the whole previous month for a past one.
           CASE WHEN m0 = date_trunc('month', public.today_rd())::date
                THEN least((m0 - interval '1 month')::date + (extract(day FROM public.today_rd())::int - 1), m0 - 1)
                ELSE m0 - 1
           END AS p_same
    FROM bounds
  ),
  acc AS (
    SELECT a.id FROM public.accounts a WHERE a.id = p_account_id
  ),
  tx AS (
    SELECT t.*,
           t.account_id = p_account_id AS is_owner,
           t.transfer_to_account_id = p_account_id AND t.type IN ('transfer', 'payment') AS is_incoming
    FROM public.transactions t
    WHERE (t.account_id = p_account_id OR t.transfer_to_account_id = p_account_id)
      AND NOT t.is_balance_adjustment
  ),
  uncategorized AS (
    SELECT t.id, t.date, t.created_at
    FROM tx t
    WHERE t.is_owner
      AND t.type IN ('income', 'expense')
      AND CASE
            WHEN EXISTS (SELECT 1 FROM public.transaction_items i WHERE i.transaction_id = t.id)
              THEN EXISTS (SELECT 1 FROM public.transaction_items i WHERE i.transaction_id = t.id AND i.category_id IS NULL)
            ELSE t.category_id IS NULL
          END
  ),
  latest AS (
    -- Adjustments do count as "last movement": they explain the latest balance change.
    SELECT t.description, t.date
    FROM public.transactions t
    WHERE t.account_id = p_account_id
       OR (t.transfer_to_account_id = p_account_id AND t.type IN ('transfer', 'payment'))
    ORDER BY t.date DESC, t.created_at DESC
    LIMIT 1
  )
  SELECT
    b.m0,
    coalesce(sum(t.amount) FILTER (WHERE t.is_owner AND t.type = 'expense' AND t.date >= b.m0 AND t.date < b.m1), 0),
    (count(*) FILTER (WHERE t.is_owner AND t.type = 'expense' AND t.date >= b.m0 AND t.date < b.m1))::integer,
    coalesce(sum(t.amount) FILTER (WHERE t.is_owner AND t.type = 'income' AND t.date >= b.m0 AND t.date < b.m1), 0),
    coalesce(sum(t.amount) FILTER (WHERE t.is_owner AND t.type = 'income' AND t.date >= b.m0 AND t.date < b.m1), 0)
      + coalesce(sum(coalesce(t.target_amount, t.amount)) FILTER (WHERE t.is_incoming AND t.date >= b.m0 AND t.date < b.m1), 0),
    coalesce(sum(t.amount) FILTER (WHERE t.is_owner AND t.type IN ('expense', 'transfer', 'payment') AND t.date >= b.m0 AND t.date < b.m1), 0),
    coalesce(sum(t.amount) FILTER (WHERE t.is_owner AND t.type = 'expense' AND t.date >= b.p0 AND t.date < b.m0), 0),
    (SELECT count(*) FROM uncategorized)::integer,
    (SELECT u.id FROM uncategorized u ORDER BY u.date DESC, u.created_at DESC LIMIT 1),
    (SELECT l.description FROM latest l),
    (SELECT l.date FROM latest l),
    coalesce(sum(t.amount) FILTER (WHERE t.is_owner AND t.type = 'expense' AND t.date >= b.p0 AND t.date <= b.p_same), 0)
  FROM b
  CROSS JOIN acc
  LEFT JOIN tx t ON true
  GROUP BY b.m0, b.p_same
$$;

REVOKE ALL ON FUNCTION public.account_month_metrics(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.account_month_metrics(uuid, date) TO authenticated;
