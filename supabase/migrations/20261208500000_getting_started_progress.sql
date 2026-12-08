-- "Primeros pasos" guide (owner-approved, ybank-buzon/maquetas/guia-primeros-pasos): what the person
-- has already done, as five flags for the signed-in user.
--   accounts   an account or card beyond the ones onboarding made (the main account, with its
--              linked dollar side, and the default cash account), made by hand or imported
--   emails     a bank email arrived (Gmail's forwarding confirmation does not count)
--   statement  a statement was applied
--   move       a movement of their own: income, expense, transfer or card payment (adjustments and
--              opening balances are not movements)
--   style      they changed how a card looks
--
-- "Changed how a card looks" cannot be read from the values: import_accounts picks a random finish
-- and new cards take their bank's colours. accounts.style_customized_at records when a person
-- changed a card's look on an existing card.

ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS style_customized_at timestamptz;
COMMENT ON COLUMN public.accounts.style_customized_at IS
  'When the person last changed this card''s look (colour, finish, pattern…) after creating it; NULL if never.';

CREATE OR REPLACE FUNCTION public.accounts_mark_style_customized()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF (NEW.color, NEW.color_secondary, NEW.card_base, NEW.card_shape_intensity, NEW.card_finish, NEW.custom_pattern, NEW.custom_text_theme)
     IS DISTINCT FROM
     (OLD.color, OLD.color_secondary, OLD.card_base, OLD.card_shape_intensity, OLD.card_finish, OLD.custom_pattern, OLD.custom_text_theme) THEN
    NEW.style_customized_at := now();
  END IF;
  RETURN NEW;
END $function$;

DROP TRIGGER IF EXISTS trg_accounts_mark_style_customized ON public.accounts;
CREATE TRIGGER trg_accounts_mark_style_customized BEFORE UPDATE ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.accounts_mark_style_customized();

CREATE OR REPLACE FUNCTION public.getting_started_progress()
RETURNS TABLE (accounts boolean, emails boolean, statement boolean, move boolean, style boolean)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH me AS (
    SELECT auth.uid() AS id,
           (SELECT p.primary_account_id FROM public.profiles p WHERE p.id = auth.uid()) AS main_id,
           -- The cash account made at sign-up: the person's first one.
           (SELECT a.id FROM public.accounts a WHERE a.user_id = auth.uid() AND a.type = 'cash'
            ORDER BY a.created_at, a.id LIMIT 1) AS cash_id
  )
  SELECT
    EXISTS (SELECT 1 FROM public.accounts a, me
            WHERE a.user_id = me.id
              AND a.id IS DISTINCT FROM me.main_id
              AND a.linked_card_id IS DISTINCT FROM me.main_id
              AND a.id IS DISTINCT FROM me.cash_id),
    EXISTS (SELECT 1 FROM public.inbound_emails e, me
            WHERE e.user_id = me.id
              AND coalesce(e.reason_code, '') <> 'gmail_forwarding_confirmation'
              AND coalesce(e.template_id, '') <> 'forwarding-confirmation'),
    EXISTS (SELECT 1 FROM public.statement_imports s, me WHERE s.user_id = me.id AND s.status = 'applied'),
    EXISTS (SELECT 1 FROM public.transactions t, me
            WHERE t.user_id = me.id AND NOT t.is_balance_adjustment
              AND t.type IN ('income', 'expense', 'transfer', 'payment')),
    EXISTS (SELECT 1 FROM public.accounts a, me WHERE a.user_id = me.id AND a.style_customized_at IS NOT NULL)
  FROM me
  WHERE me.id IS NOT NULL
$$;

REVOKE ALL ON FUNCTION public.getting_started_progress() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.getting_started_progress() TO authenticated;
