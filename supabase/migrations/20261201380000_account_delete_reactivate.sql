-- Archive, reactivate and delete accounts safely (owner's request, 2026-12-01).
--
-- The app could archive an account (is_active = false) but never bring it back, and had no real
-- delete. Worse, the policy accounts_owner_all let any signed-in user DELETE their account straight
-- through the API: the foreign keys then delete its movements in cascade (ON DELETE CASCADE) and
-- blank the destination of transfers that reached it (SET NULL), and the balance trigger fires on
-- each of those rows, so the user's OTHER accounts lose or change balance silently.
--
--   * Direct DELETE on accounts is closed: the policy is split into select / insert / update and
--     DELETE is revoked. Deleting goes through delete_account().
--   * delete_account(): only an account without any movement (as source or destination), together
--     with the dollar side of a dual card. With history: archive it instead.
--   * archive_account() / reactivate_account(): the account and its dollar side together.

DROP POLICY accounts_owner_all ON public.accounts;
CREATE POLICY accounts_select_own ON public.accounts FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
CREATE POLICY accounts_insert_own ON public.accounts FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY accounts_update_own ON public.accounts FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
REVOKE DELETE, TRUNCATE ON public.accounts FROM anon, authenticated;

-- The account and, for a dual card, its dollar side. The dollar side alone is not a card to manage.
CREATE FUNCTION public.account_family(p_account_id uuid)
RETURNS uuid[]
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT array_agg(a.id) FROM public.accounts a WHERE a.id = p_account_id OR a.linked_card_id = p_account_id
$$;

CREATE FUNCTION public.archive_account(p_account_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  -- RLS: only the caller's accounts are visible and updatable.
  IF NOT EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = p_account_id AND a.linked_card_id IS NULL) THEN
    PERFORM public.app_error('ybank.account_not_found', 'Cuenta no encontrada', '{}'::jsonb, 'no_data_found');
  END IF;
  UPDATE public.accounts SET is_active = false WHERE id = ANY (public.account_family(p_account_id));
END $$;

CREATE FUNCTION public.reactivate_account(p_account_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = p_account_id AND a.linked_card_id IS NULL) THEN
    PERFORM public.app_error('ybank.account_not_found', 'Cuenta no encontrada', '{}'::jsonb, 'no_data_found');
  END IF;
  UPDATE public.accounts SET is_active = true WHERE id = ANY (public.account_family(p_account_id));
END $$;

-- Users cannot DELETE accounts any more, so this runs as its owner; it checks the caller owns the
-- account and that nothing references it as a movement.
CREATE FUNCTION public.delete_account(p_account_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_account public.accounts;
  v_ids uuid[];
  v_movements bigint;
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  SELECT * INTO v_account FROM public.accounts a WHERE a.id = p_account_id AND a.user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.app_error('ybank.account_not_found', 'Cuenta no encontrada', '{}'::jsonb, 'no_data_found');
  END IF;
  IF v_account.linked_card_id IS NOT NULL THEN
    PERFORM public.app_error('ybank.delete_dollar_side', 'Elimina la tarjeta completa, no solo su parte en dólares', '{}'::jsonb, 'check_violation');
  END IF;

  v_ids := public.account_family(p_account_id);
  SELECT count(*) INTO v_movements FROM public.transactions t
  WHERE t.account_id = ANY (v_ids) OR t.transfer_to_account_id = ANY (v_ids);
  IF v_movements > 0 THEN
    PERFORM public.app_error('ybank.account_has_movements',
      format('Esta cuenta tiene %s movimientos: archívala en vez de eliminarla', v_movements),
      jsonb_build_object('count', v_movements), 'check_violation');
  END IF;

  -- The dollar side first (it points at the card), then the card. Digits, nicknames and statements
  -- of an account without movements go with it (their foreign keys cascade).
  DELETE FROM public.accounts WHERE id = ANY (v_ids) AND linked_card_id IS NOT NULL;
  DELETE FROM public.accounts WHERE id = p_account_id;
END $$;

REVOKE ALL ON FUNCTION public.account_family(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.archive_account(uuid), public.reactivate_account(uuid), public.delete_account(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.account_family(uuid), public.archive_account(uuid), public.reactivate_account(uuid), public.delete_account(uuid) TO authenticated;
