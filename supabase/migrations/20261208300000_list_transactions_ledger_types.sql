-- Cuentas, month ledger made interactive (owner-approved, frontend 2026-12-08): touching
-- "Gastos 38,450" filters the account's list by type and month, and the rows must add up to that
-- figure. Inside an account, list_transactions grouped differently from account_month_metrics:
-- "income" included transfers received, "expense" transfers sent, "transfer" left card payments
-- out, and balance adjustments were in every group.
--
-- Now, only when p_account_id is given: income and expense are those booked on the account,
-- "transfer" (or "payment") is every transfer or card payment in or out, and adjustments are
-- left out of any type filter (with no type they are still listed). How a row is shown (sign,
-- received transfer as income, original_type) does not change; without an account the filter is
-- the movement's own type, as before.

CREATE OR REPLACE FUNCTION public.list_transactions(
  p_account_id uuid DEFAULT NULL,
  p_type public.transaction_type DEFAULT NULL,
  p_category_id uuid DEFAULT NULL,
  p_tag_id uuid DEFAULT NULL,
  p_start_date date DEFAULT NULL,
  p_end_date date DEFAULT NULL,
  p_search text DEFAULT NULL,
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH matched AS (
    SELECT t.id, t.date, t.created_at, t.category_id
    FROM public.transactions t
    WHERE (p_account_id IS NULL OR t.account_id = p_account_id OR t.transfer_to_account_id = p_account_id)
      AND (p_type IS NULL
           OR (p_account_id IS NULL AND t.type = p_type)
           -- Inside an account, the same groups as its month ledger (account_month_metrics):
           -- income and spending booked on it, transfers and card payments either way, and no
           -- balance adjustments (they are neither).
           OR (p_account_id IS NOT NULL AND NOT t.is_balance_adjustment AND (
                (p_type IN ('income', 'expense') AND t.type = p_type AND t.account_id = p_account_id)
             OR (p_type IN ('transfer', 'payment') AND t.type IN ('transfer', 'payment')))))
      AND (p_start_date IS NULL OR t.date >= p_start_date)
      AND (p_end_date IS NULL OR t.date <= p_end_date)
      AND (coalesce(btrim(p_search), '') = '' OR strpos(lower(t.description), lower(btrim(p_search))) > 0)
      AND (p_tag_id IS NULL OR EXISTS (
             SELECT 1 FROM public.transaction_tags g WHERE g.transaction_id = t.id AND g.tag_id = p_tag_id))
  ),
  -- One row per movement, or per matching item under a category filter.
  listed AS (
    SELECT m.id, m.date, m.created_at, i.id AS item_id, i.created_at AS item_created_at
    FROM matched m
    LEFT JOIN public.transaction_items i ON p_category_id IS NOT NULL AND i.transaction_id = m.id AND i.category_id = p_category_id
    WHERE p_category_id IS NULL OR i.id IS NOT NULL OR m.category_id = p_category_id
  ),
  -- The id breaks ties: movements saved together share date and created_at, and without it a page
  -- could repeat or skip rows.
  page AS (
    SELECT l.*, row_number() OVER (ORDER BY l.date DESC, l.created_at DESC, l.id DESC, l.item_created_at, l.item_id) AS n
    FROM listed l
    ORDER BY n
    LIMIT least(greatest(coalesce(p_limit, 20), 1), 100)
    OFFSET greatest(coalesce(p_offset, 0), 0)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM listed),
    'transactions', coalesce((
      SELECT jsonb_agg(
        to_jsonb(t)
        || jsonb_build_object(
             'original_type', t.type,
             'category', (SELECT jsonb_build_object('name', c.name, 'icon', c.icon, 'color', c.color) FROM public.categories c WHERE c.id = t.category_id),
             'account', (SELECT jsonb_build_object('name', a.name, 'currency', a.currency) FROM public.accounts a WHERE a.id = t.account_id),
             'transfer_to_account', (SELECT jsonb_build_object('name', a.name, 'currency', a.currency) FROM public.accounts a WHERE a.id = t.transfer_to_account_id),
             'tags', coalesce((
               SELECT jsonb_agg(jsonb_build_object('tag', jsonb_build_object('id', tag.id, 'name', tag.name)) ORDER BY tag.name)
               FROM public.transaction_tags g JOIN public.tags tag ON tag.id = g.tag_id WHERE g.transaction_id = t.id), '[]'::jsonb))
        || CASE
             WHEN i.id IS NOT NULL THEN jsonb_build_object(
               'id', t.id || '-item-' || i.id,
               'is_split_child', true,
               -- An item of a transfer (its DGII tax) is spending; an item of an income is income.
               'type', CASE WHEN t.type = 'income' THEN 'income' ELSE 'expense' END,
               'amount', i.unit_price * coalesce(i.quantity, 1),
               'description', concat_ws(' ', nullif(t.description, ''), '↳', coalesce(nullif(i.name, ''), 'Desglose')),
               'category_id', i.category_id,
               'category', (SELECT jsonb_build_object('id', c.id, 'name', c.name, 'icon', c.icon, 'color', c.color) FROM public.categories c WHERE c.id = i.category_id),
               'items', '[]'::jsonb)
             ELSE jsonb_build_object(
               'type', CASE
                 WHEN t.type = 'transfer' AND t.transfer_to_account_id = p_account_id THEN 'income'
                 WHEN t.type = 'transfer' AND t.account_id = p_account_id THEN 'expense'
                 ELSE t.type::text END,
               'amount', CASE
                 WHEN t.type = 'transfer' AND t.transfer_to_account_id = p_account_id THEN coalesce(nullif(t.target_amount, 0), t.amount)
                 ELSE t.amount END,
               'items', CASE WHEN p_category_id IS NOT NULL THEN '[]'::jsonb ELSE coalesce((
                 SELECT jsonb_agg(to_jsonb(x) || jsonb_build_object('category',
                          (SELECT jsonb_build_object('id', c.id, 'name', c.name, 'icon', c.icon) FROM public.categories c WHERE c.id = x.category_id))
                          ORDER BY x.created_at, x.id)
                 FROM public.transaction_items x WHERE x.transaction_id = t.id), '[]'::jsonb) END)
           END
        ORDER BY p.n)
      FROM page p
      JOIN public.transactions t ON t.id = p.id
      LEFT JOIN public.transaction_items i ON i.id = p.item_id), '[]'::jsonb))
$$;

REVOKE ALL ON FUNCTION public.list_transactions(uuid, public.transaction_type, uuid, uuid, date, date, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_transactions(uuid, public.transaction_type, uuid, uuid, date, date, text, integer, integer) TO authenticated;
