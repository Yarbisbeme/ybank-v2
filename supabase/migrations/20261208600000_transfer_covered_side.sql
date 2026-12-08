-- Transfers between own accounts in statement imports (docs/propuestas/estados-transferencias-propias.md
-- §3, owner-approved 2026-12-08), first piece: a transfer side that does not move its account.
--
-- A transfer recorded from a statement can be dated before the other account existed in YBank, or
-- before its latest balance adjustment: that account's balance already holds it. Moving it again
-- counts the money twice (the 2026-12-08 incident, from the other side). transactions.covered_side
-- says which side ('source' or 'destination') leaves its account untouched. The balance trigger,
-- account_balance_check(), account_balance_at() and card_payments_since() all honour it, so the
-- history keeps matching every balance. Nothing sets it yet: statement_apply will, in the next piece.

ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS covered_side text;
ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS transactions_covered_side_check;
ALTER TABLE public.transactions ADD CONSTRAINT transactions_covered_side_check CHECK (
  covered_side IS NULL
  OR (type IN ('transfer', 'payment')
      AND (covered_side = 'source' OR (covered_side = 'destination' AND transfer_to_account_id IS NOT NULL))));
COMMENT ON COLUMN public.transactions.covered_side IS
  'source or destination: that side does not move its account, whose opening balance or latest adjustment already holds it.';

CREATE OR REPLACE FUNCTION public.handle_transaction_before_changes()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_rate numeric;
  v_old_dest_amount numeric;
  v_final boolean := coalesce(current_setting('ybank.amounts_final', true), '') = 'on';
BEGIN
  -- Phase 1: undo OLD's effect on balances (UPDATE / DELETE).
  IF (TG_OP = 'DELETE' OR TG_OP = 'UPDATE') THEN
    -- Same fallback as phase 3: undoing and re-applying a row must cancel out exactly.
    v_old_dest_amount := COALESCE(OLD.target_amount, OLD.amount);

    IF OLD.type = 'expense' THEN
      UPDATE public.accounts SET current_balance = current_balance + OLD.amount WHERE id = OLD.account_id;
    ELSIF OLD.type = 'income' THEN
      UPDATE public.accounts SET current_balance = current_balance - OLD.amount WHERE id = OLD.account_id;
    ELSIF (OLD.type = 'transfer' OR OLD.type = 'payment') THEN
      -- A covered side never moved its account (transactions.covered_side): nothing to undo there.
      IF OLD.covered_side IS DISTINCT FROM 'source' THEN
        UPDATE public.accounts SET current_balance = current_balance + OLD.amount WHERE id = OLD.account_id;
      END IF;
      IF OLD.transfer_to_account_id IS NOT NULL AND OLD.covered_side IS DISTINCT FROM 'destination' THEN
        UPDATE public.accounts SET current_balance = current_balance - v_old_dest_amount WHERE id = OLD.transfer_to_account_id;
      END IF;
    END IF;
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    NEW.transfer_kind := public.classify_transfer(NEW.type, NEW.description, NEW.account_id, NEW.transfer_to_account_id);
  END IF;

  -- Phase 2: derive amounts for transfers/payments, unless save_transaction() already did.
  IF NOT v_final AND (
     (TG_OP = 'INSERT' AND NEW.type IN ('transfer', 'payment')) OR
     (TG_OP = 'UPDATE' AND NEW.type IN ('transfer', 'payment') AND OLD.type NOT IN ('transfer', 'payment'))) THEN

    IF NEW.exchange_rate IS NOT NULL AND NEW.target_amount IS NULL THEN
      PERFORM public.app_error('ybank.cross_currency_target_required', 'Una transferencia entre monedas necesita el monto de destino', jsonb_build_object('exchangeRate', NEW.exchange_rate), 'check_violation');
    END IF;

    SELECT t.rate INTO v_rate FROM public.transfer_tax_rule(NEW.date, NEW.transfer_kind) t;

    IF NEW.exchange_rate IS NULL THEN
      NEW.target_amount := NEW.amount;
    END IF;
    IF v_rate IS NOT NULL THEN
      NEW.amount := NEW.amount + round(NEW.amount * v_rate, 2);
    END IF;
  END IF;

  -- A covered side belongs to one account: moving the movement to another account, or making it
  -- something other than a transfer, applies it in full again.
  IF TG_OP = 'UPDATE' AND NEW.covered_side IS NOT NULL AND NEW.covered_side IS NOT DISTINCT FROM OLD.covered_side AND (
       NEW.type NOT IN ('transfer', 'payment')
    OR (NEW.covered_side = 'source' AND NEW.account_id IS DISTINCT FROM OLD.account_id)
    OR (NEW.covered_side = 'destination' AND NEW.transfer_to_account_id IS DISTINCT FROM OLD.transfer_to_account_id)) THEN
    NEW.covered_side := NULL;
  END IF;

  -- Phase 3: apply NEW's effect on balances (INSERT / UPDATE).
  IF (TG_OP = 'INSERT' OR TG_OP = 'UPDATE') THEN
    IF NEW.type = 'expense' THEN
      UPDATE public.accounts SET current_balance = current_balance - NEW.amount WHERE id = NEW.account_id;
    ELSIF NEW.type = 'income' THEN
      UPDATE public.accounts SET current_balance = current_balance + NEW.amount WHERE id = NEW.account_id;
    ELSIF (NEW.type = 'transfer' OR NEW.type = 'payment') THEN
      IF NEW.covered_side IS DISTINCT FROM 'source' THEN
        UPDATE public.accounts SET current_balance = current_balance - NEW.amount WHERE id = NEW.account_id;
      END IF;
      IF NEW.transfer_to_account_id IS NOT NULL AND NEW.covered_side IS DISTINCT FROM 'destination' THEN
        UPDATE public.accounts SET current_balance = current_balance + COALESCE(NEW.target_amount, NEW.amount) WHERE id = NEW.transfer_to_account_id;
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  ELSE
    RETURN NEW;
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.account_balance_at(p_account_id uuid, p_date date)
 RETURNS numeric
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT a.current_balance
    - coalesce((SELECT sum(CASE WHEN t.type = 'income' THEN t.amount ELSE -t.amount END)
                FROM public.transactions t
                WHERE t.account_id = a.id AND t.date > p_date AND t.covered_side IS DISTINCT FROM 'source'), 0)
    - coalesce((SELECT sum(coalesce(t.target_amount, t.amount))
                FROM public.transactions t
                WHERE t.transfer_to_account_id = a.id AND t.type IN ('transfer', 'payment') AND t.date > p_date
                  AND t.covered_side IS DISTINCT FROM 'destination'), 0)
  FROM public.accounts a WHERE a.id = p_account_id
$function$;

CREATE OR REPLACE FUNCTION public.card_payments_since(p_account_id uuid, p_date date)
 RETURNS numeric
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT coalesce(sum(coalesce(t.target_amount, t.amount)), 0)
  FROM public.transactions t
  WHERE t.transfer_to_account_id = p_account_id AND t.type IN ('transfer', 'payment') AND t.date > p_date
    AND t.covered_side IS DISTINCT FROM 'destination'
$function$;

CREATE OR REPLACE FUNCTION public.account_balance_check(p_account_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(account_id uuid, name text, type text, currency text, initial_balance numeric, current_balance numeric, computed_balance numeric, difference numeric, movements integer, adjustments integer, received_without_target integer, transfers_without_tax_item integer, last_movement date)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  WITH own AS (
    SELECT t.account_id AS acc,
           sum(CASE WHEN t.covered_side = 'source' THEN 0 WHEN t.type = 'income' THEN t.amount ELSE -t.amount END) AS net,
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
      AND t.covered_side IS DISTINCT FROM 'destination'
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
$function$;
