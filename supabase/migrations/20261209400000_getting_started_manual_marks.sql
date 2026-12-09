-- "Primeros pasos": a step can be ticked by hand (owner's decision, 2026-12-09). Someone who does
-- not use Gmail, or has no statement to import, must not carry an unfinishable list. The person
-- ticks the step's circle; it is kept in their profile (every device) and can be unticked. A step
-- also done for real stays done: the screen shows done = done for real OR ticked by hand.
--
-- The same day the owner dropped the "add your accounts" step (onboarding already makes the main
-- account; a statement of an account YBank does not have now creates it, phase D). Its flag is
-- still returned so a screen that has not changed yet keeps working.

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS getting_started_marked text[] NOT NULL DEFAULT '{}';
COMMENT ON COLUMN public.profiles.getting_started_marked IS
  '"Primeros pasos" steps the person ticked by hand (emails, statement, move, style, accounts).';

CREATE OR REPLACE FUNCTION public.set_getting_started_mark(p_step text, p_done boolean)
RETURNS text[]
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_marked text[];
BEGIN
  IF auth.uid() IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  IF p_step IS NULL OR p_step NOT IN ('emails', 'statement', 'move', 'style', 'accounts') OR p_done IS NULL THEN
    PERFORM public.app_error('ybank.getting_started_step_unknown', 'Paso no válido', jsonb_build_object('step', p_step), 'check_violation');
  END IF;
  UPDATE public.profiles p
  SET getting_started_marked = CASE
        WHEN p_done THEN (SELECT array_agg(DISTINCT s ORDER BY s) FROM unnest(p.getting_started_marked || p_step) s)
        ELSE array_remove(p.getting_started_marked, p_step) END
  WHERE p.id = auth.uid()
  RETURNING getting_started_marked INTO v_marked;
  RETURN coalesce(v_marked, '{}');
END $$;
REVOKE ALL ON FUNCTION public.set_getting_started_mark(text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_getting_started_mark(text, boolean) TO authenticated;

-- The flags say what was done for real; marked says what the person ticked by hand.
DROP FUNCTION IF EXISTS public.getting_started_progress();
CREATE FUNCTION public.getting_started_progress()
RETURNS TABLE (accounts boolean, emails boolean, statement boolean, move boolean, style boolean, marked text[])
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
    EXISTS (SELECT 1 FROM public.accounts a, me WHERE a.user_id = me.id AND a.style_customized_at IS NOT NULL),
    coalesce((SELECT p.getting_started_marked FROM public.profiles p WHERE p.id = me.id), '{}')
  FROM me
  WHERE me.id IS NOT NULL
$$;
REVOKE ALL ON FUNCTION public.getting_started_progress() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.getting_started_progress() TO authenticated;
