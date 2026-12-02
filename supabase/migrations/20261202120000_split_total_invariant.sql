-- The items of a movement always add up to its amount, whoever writes them (doc 04, step 2).
--
-- save_transaction checks the split, but the API also lets the owner of a movement change its items
-- directly (RLS only checks ownership): a client could leave a split that does not add up, and the
-- spending by category would stop matching the balance. The rule now lives on the tables.
--
-- Deferred to the end of the transaction, so several items (or the amount and its items) can change
-- together. A movement without items has no split and is not checked. Measured before adding it:
-- no movement breaks the rule in staging nor in production.

CREATE FUNCTION public.check_split_total()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER -- sees every item of the movement, whatever role is committing
SET search_path = ''
AS $$
DECLARE
  v_ids uuid[];
  v_bad record;
BEGIN
  IF TG_TABLE_NAME = 'transactions' THEN
    v_ids := ARRAY[NEW.id];
  ELSIF TG_OP = 'INSERT' THEN
    v_ids := ARRAY[NEW.transaction_id];
  ELSIF TG_OP = 'DELETE' THEN
    v_ids := ARRAY[OLD.transaction_id];
  ELSE
    v_ids := ARRAY[OLD.transaction_id, NEW.transaction_id];
  END IF;

  SELECT t.amount, sum(i.unit_price * coalesce(i.quantity, 1)) AS total INTO v_bad
  FROM public.transactions t
  JOIN public.transaction_items i ON i.transaction_id = t.id
  WHERE t.id = ANY (v_ids)
  GROUP BY t.id, t.amount
  HAVING abs(sum(i.unit_price * coalesce(i.quantity, 1)) - t.amount) > 0.01
  LIMIT 1;
  IF FOUND THEN
    PERFORM public.app_error('ybank.split_total_mismatch',
      format('La suma del desglose (%s) no coincide con el monto (%s)', v_bad.total, v_bad.amount),
      jsonb_build_object('itemsTotal', v_bad.total, 'amount', v_bad.amount), 'check_violation');
  END IF;
  RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION public.check_split_total() FROM PUBLIC, anon, authenticated;

CREATE CONSTRAINT TRIGGER trg_transaction_items_split_total
  AFTER INSERT OR UPDATE OR DELETE ON public.transaction_items
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.check_split_total();

CREATE CONSTRAINT TRIGGER trg_transactions_split_total
  AFTER UPDATE OF amount ON public.transactions
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.check_split_total();
