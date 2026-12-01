-- credit_health: the nearest cutoff among the cards that OWE something (the scenario the owner
-- approved for Inicio; 20261201280000 took every card with a cutoff day). A card without debt has
-- nothing to pay at its cutoff. Same signature and result: no client changes.

CREATE OR REPLACE FUNCTION public.credit_health(p_currency text DEFAULT 'DOP'::text)
 RETURNS TABLE(currency text, total_limit numeric, total_used numeric, used_percent numeric, cards_counted integer, cards_without_limit integer, rate_missing boolean, next_cutoff date, days_to_cutoff integer, next_cutoff_account_id uuid)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  WITH cards AS (
    -- RLS: only the caller's accounts.
    SELECT a.id, a.institution_id
    FROM public.accounts a
    WHERE a.type = 'credit_card' AND a.is_active AND a.linked_card_id IS NULL
  ),
  per_card AS (
    SELECT c.id, s.currency AS card_currency, s.credit_limit, s.available, s.debt_secondary, s.debt_primary,
           CASE WHEN s.currency = p_currency THEN 1::numeric
                WHEN s.currency = 'USD' AND p_currency = 'DOP' THEN public.bank_rate(c.institution_id, 'sell')
                WHEN s.currency = 'DOP' AND p_currency = 'USD' THEN 1 / nullif(public.bank_rate(c.institution_id, 'sell'), 0)
           END AS to_target,
           -- A dual card's dollar debt counts against "available" only at a real rate.
           (s.secondary_id IS NOT NULL AND s.debt_secondary > 0 AND public.bank_rate(c.institution_id, 'sell') IS NULL) AS dual_without_rate,
           y.last_cutoff, y.next_cutoff
    FROM cards c
    CROSS JOIN LATERAL public.credit_card_summary(c.id) s
    CROSS JOIN LATERAL public.credit_card_cycle(c.id, public.today_rd()) y
  ),
  with_limit AS (
    SELECT * FROM per_card WHERE coalesce(credit_limit, 0) > 0 AND available IS NOT NULL
  ),
  totals AS (
    SELECT
      bool_or(to_target IS NULL OR dual_without_rate) AS rate_missing,
      sum(credit_limit * to_target) AS total_limit,
      sum(greatest(0, credit_limit - available) * to_target) AS total_used,
      count(*)::integer AS cards_counted
    FROM with_limit
  ),
  cutoff AS (
    SELECT p.id,
           CASE WHEN p.last_cutoff = public.today_rd() THEN p.last_cutoff ELSE p.next_cutoff END AS day
    FROM per_card p
    -- Only a card that owes something has a cutoff worth announcing (owner-approved scenario).
    WHERE p.next_cutoff IS NOT NULL AND (coalesce(p.debt_primary, 0) > 0 OR coalesce(p.debt_secondary, 0) > 0)
    ORDER BY 2, p.id
    LIMIT 1
  )
  SELECT
    p_currency,
    CASE WHEN coalesce(t.rate_missing, false) THEN NULL ELSE round(t.total_limit, 2) END,
    CASE WHEN coalesce(t.rate_missing, false) THEN NULL ELSE round(t.total_used, 2) END,
    CASE WHEN coalesce(t.rate_missing, false) OR coalesce(t.total_limit, 0) = 0 THEN NULL
         ELSE round(100 * t.total_used / t.total_limit, 1) END,
    coalesce(t.cards_counted, 0),
    (SELECT count(*)::integer FROM per_card WHERE coalesce(credit_limit, 0) = 0),
    coalesce(t.rate_missing, false),
    c.day,
    (c.day - public.today_rd())::integer,
    c.id
  FROM totals t
  LEFT JOIN cutoff c ON true
$function$;
