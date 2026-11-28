-- The balance trigger can no longer leave a balance NULL.
--
-- Incident (production, 2026-11-28): the 2.1 backfill `UPDATE transactions SET updated_at = ...`
-- fired this trigger on every row. For 4 legacy transfers received without target_amount, phase 1
-- undid them with `amount / 1.0015` and phase 3 re-applied them with `NULL`, so the destination
-- card's balance became NULL. It was restored with the owner's authorization (exact value derived
-- from the before/after sum of balances).
--
-- Fix: both phases use the same fallback, COALESCE(target_amount, amount), so undoing and
-- re-applying any row cancels out exactly and never yields NULL. It is also the value
-- account_balance_check() uses. The 4 legacy rows get target_amount = amount explicitly; with the
-- new trigger that update is neutral for every balance.

CREATE OR REPLACE FUNCTION public.handle_transaction_before_changes() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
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
      UPDATE public.accounts SET current_balance = current_balance + OLD.amount WHERE id = OLD.account_id;
      IF OLD.transfer_to_account_id IS NOT NULL THEN
        UPDATE public.accounts SET current_balance = current_balance - v_old_dest_amount WHERE id = OLD.transfer_to_account_id;
      END IF;
    END IF;
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    NEW.transfer_kind := public.classify_transfer(NEW.type, NEW.description, NEW.transfer_to_account_id);
  END IF;

  -- Phase 2: derive amounts for transfers/payments, unless save_transaction() already did.
  IF NOT v_final AND (
     (TG_OP = 'INSERT' AND NEW.type IN ('transfer', 'payment')) OR
     (TG_OP = 'UPDATE' AND NEW.type IN ('transfer', 'payment') AND OLD.type NOT IN ('transfer', 'payment'))) THEN

    IF NEW.exchange_rate IS NOT NULL AND NEW.target_amount IS NULL THEN
      RAISE EXCEPTION 'Cross-currency transfer requires target_amount (exchange_rate = %)', NEW.exchange_rate
        USING ERRCODE = 'check_violation';
    END IF;

    SELECT t.rate INTO v_rate FROM public.transfer_tax_rule(NEW.date, NEW.transfer_kind) t;

    IF NEW.exchange_rate IS NULL THEN
      NEW.target_amount := NEW.amount;
    END IF;
    IF v_rate IS NOT NULL THEN
      NEW.amount := NEW.amount + round(NEW.amount * v_rate, 2);
    END IF;
  END IF;

  -- Phase 3: apply NEW's effect on balances (INSERT / UPDATE).
  IF (TG_OP = 'INSERT' OR TG_OP = 'UPDATE') THEN
    IF NEW.type = 'expense' THEN
      UPDATE public.accounts SET current_balance = current_balance - NEW.amount WHERE id = NEW.account_id;
    ELSIF NEW.type = 'income' THEN
      UPDATE public.accounts SET current_balance = current_balance + NEW.amount WHERE id = NEW.account_id;
    ELSIF (NEW.type = 'transfer' OR NEW.type = 'payment') THEN
      UPDATE public.accounts SET current_balance = current_balance - NEW.amount WHERE id = NEW.account_id;
      IF NEW.transfer_to_account_id IS NOT NULL THEN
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
$$;

-- Make the legacy rows explicit (neutral: undo and re-apply use the same amount).
UPDATE public.transactions
SET target_amount = amount
WHERE transfer_to_account_id IS NOT NULL
  AND target_amount IS NULL
  AND type IN ('transfer', 'payment');
