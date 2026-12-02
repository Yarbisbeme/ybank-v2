-- archive_account / reactivate_account failed on a dual card (#145, found by the UI's E2E):
-- "tuple to be updated was already modified by an operation triggered by the current command".
-- They updated the card and its dollar side in one statement, but trg_accounts_card_link
-- (20261129100000_dual_currency_cards.sql) already copies is_active from the card to its dollar
-- side, so Postgres refused the second row. Only the card is updated now; the trigger moves its
-- dollar side, as it does for the account editor.
CREATE OR REPLACE FUNCTION public.archive_account(p_account_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  -- RLS: only the caller's accounts are visible and updatable. The dollar side alone is not managed.
  UPDATE public.accounts SET is_active = false WHERE id = p_account_id AND linked_card_id IS NULL;
  IF NOT FOUND THEN
    PERFORM public.app_error('ybank.account_not_found', 'Cuenta no encontrada', '{}'::jsonb, 'no_data_found');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.reactivate_account(p_account_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  UPDATE public.accounts SET is_active = true WHERE id = p_account_id AND linked_card_id IS NULL;
  IF NOT FOUND THEN
    PERFORM public.app_error('ybank.account_not_found', 'Cuenta no encontrada', '{}'::jsonb, 'no_data_found');
  END IF;
END $$;
