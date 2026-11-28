-- Phase 2.3c: compare each account's stored balance with the one its history implies.
--
-- accounts.current_balance is maintained incrementally by triggers. Bugs in earlier versions
-- (balance edits that only wrote initial_balance, transfer edits losing their tax: B2, the
-- 0.15 % charged on own transfers) left balances that no longer match the movements: in
-- production 16 of 37 accounts. This function only READS: it tells which accounts differ,
-- by how much, and gives hints about why. Correcting them is Phase 2.5, with the owner.
--
-- Recomputed balance, mirroring the balance trigger:
--   initial_balance
--   + income booked on the account             - expenses booked on the account
--   - transfers/payments sent (tax included)    + transfers/payments received (target_amount)

CREATE FUNCTION public.account_balance_check(p_account_id uuid DEFAULT NULL)
RETURNS TABLE (
  account_id                 uuid,
  name                       text,
  type                       text,
  currency                   text,
  initial_balance            numeric,
  current_balance            numeric,
  computed_balance           numeric,
  difference                 numeric,   -- current - computed (0 = consistent)
  movements                  integer,
  adjustments                integer,
  received_without_target    integer,   -- incoming transfers with no target_amount (amount used)
  transfers_without_tax_item integer,   -- taxed kinds whose DGII item is missing (B2 edits)
  last_movement              date
)
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  WITH own AS (
    SELECT t.account_id AS acc,
           sum(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END) AS net,
           count(*) AS n,
           count(*) FILTER (WHERE t.is_balance_adjustment) AS adj,
           max(t.date) AS last_date
    FROM public.transactions t
    GROUP BY t.account_id
  ),
  received AS (
    SELECT t.transfer_to_account_id AS acc,
           sum(coalesce(t.target_amount, t.amount)) AS net,
           count(*) AS n,
           count(*) FILTER (WHERE t.target_amount IS NULL) AS without_target,
           max(t.date) AS last_date
    FROM public.transactions t
    WHERE t.transfer_to_account_id IS NOT NULL AND t.type IN ('transfer', 'payment')
    GROUP BY t.transfer_to_account_id
  ),
  untaxed AS (
    -- Sent transfers whose amount equals what arrived and that have no DGII item, although
    -- their kind is taxed today (third party / card payment). Typical of B2 edits.
    SELECT t.account_id AS acc, count(*) AS n
    FROM public.transactions t
    WHERE t.type IN ('transfer', 'payment')
      AND coalesce(t.description, '') NOT ILIKE '%PayPal%'
      AND (t.type = 'payment' OR t.transfer_to_account_id IS NULL
           OR EXISTS (SELECT 1 FROM public.accounts d WHERE d.id = t.transfer_to_account_id AND d.type = 'credit_card'))
      AND t.exchange_rate IS NULL
      AND t.target_amount = t.amount
      AND NOT EXISTS (SELECT 1 FROM public.transaction_items i WHERE i.transaction_id = t.id AND i.tax_rule_id IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM public.transaction_items i WHERE i.transaction_id = t.id AND i.name LIKE 'Comisión DGII%')
    GROUP BY t.account_id
  )
  SELECT
    a.id,
    a.name,
    a.type::text,
    a.currency::text,
    a.initial_balance,
    a.current_balance,
    a.initial_balance + coalesce(o.net, 0) + coalesce(r.net, 0),
    a.current_balance - (a.initial_balance + coalesce(o.net, 0) + coalesce(r.net, 0)),
    (coalesce(o.n, 0) + coalesce(r.n, 0))::integer,
    coalesce(o.adj, 0)::integer,
    coalesce(r.without_target, 0)::integer,
    coalesce(u.n, 0)::integer,
    greatest(o.last_date, r.last_date)
  FROM public.accounts a
  LEFT JOIN own o ON o.acc = a.id
  LEFT JOIN received r ON r.acc = a.id
  LEFT JOIN untaxed u ON u.acc = a.id
  WHERE p_account_id IS NULL OR a.id = p_account_id
  ORDER BY abs(a.current_balance - (a.initial_balance + coalesce(o.net, 0) + coalesce(r.net, 0))) DESC, a.name
$$;

REVOKE ALL ON FUNCTION public.account_balance_check(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.account_balance_check(uuid) TO authenticated;

-- Read-only diagnostics (`supabase db query --read-only`) run as this role on hosted projects.
-- The function only reads, so letting it run there is safe; it does not exist locally.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_read_only_user') THEN
    GRANT EXECUTE ON FUNCTION public.account_balance_check(uuid) TO supabase_read_only_user;
  END IF;
END $$;
