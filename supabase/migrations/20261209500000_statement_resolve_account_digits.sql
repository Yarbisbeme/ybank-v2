-- A statement is never matched to an account that has other card digits (reported by the frontend
-- session, 2026-12-09, verified on local).
--
-- statement_resolve_account fell back to "the only savings/checking of that bank and currency" when
-- the statement's last four matched no account or alias, even if that account had other digits.
-- A user with one APAP DOP account ·1111 who uploaded the statement of another APAP account ·2222
-- got it compared with, and could apply it to, ·1111; and phase D (not_found + "create this
-- account") was never offered, precisely when the account does not exist in YBank.
--
-- Rule now: when the statement brings its last four, the bank fallback only considers accounts
-- with no digits at all (no last_4_digits and no digit alias): those cannot contradict it. When the
-- statement brings no digits, the fallback is unchanged (the only savings/checking of that bank).
-- An explicit p_req_account is unchanged. Same as the live definition otherwise.

CREATE OR REPLACE FUNCTION public.statement_resolve_account(p_req_account uuid, p_last4 text, p_bank_id text, p_currency text)
 RETURNS TABLE(id uuid, name text, type text, currency text, last_4_digits text)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_account uuid;
  v_has_digits boolean := coalesce(p_last4 ~ '^\d{4}$', false);
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;

  IF p_req_account IS NOT NULL THEN
    RETURN QUERY
    SELECT a.id, a.name, a.type::text, a.currency::text, a.last_4_digits
    FROM public.accounts a
    WHERE a.id = p_req_account AND a.user_id = v_user AND a.is_active;

    IF NOT FOUND THEN
      PERFORM public.app_error('ybank.account_not_found', 'Cuenta no encontrada', '{}'::jsonb, 'no_data_found');
    END IF;
    RETURN;
  END IF;

  IF v_has_digits THEN
    SELECT CASE WHEN count(*) = 1 THEN min(a.id::text)::uuid END INTO v_account
    FROM public.accounts a
    WHERE a.user_id = v_user AND a.is_active AND a.currency::text = p_currency
      AND (a.last_4_digits = p_last4
           OR EXISTS (SELECT 1 FROM public.account_digit_aliases d WHERE d.account_id = a.id AND d.last4 = p_last4));
  END IF;

  IF v_account IS NULL AND p_bank_id IS NOT NULL THEN
    SELECT CASE WHEN count(*) = 1 THEN min(a.id::text)::uuid END INTO v_account
    FROM public.accounts a
    JOIN public.institutions i ON i.id = a.institution_id
    WHERE a.user_id = v_user AND a.is_active AND a.type IN ('checking', 'savings')
      AND a.currency::text = p_currency AND i.bank_code = p_bank_id
      -- Digits on the statement: an account with any other digits is a different account.
      AND (NOT v_has_digits
           OR (nullif(btrim(a.last_4_digits), '') IS NULL
               AND NOT EXISTS (SELECT 1 FROM public.account_digit_aliases d WHERE d.account_id = a.id)));
  END IF;

  IF v_account IS NOT NULL THEN
    RETURN QUERY
    SELECT a.id, a.name, a.type::text, a.currency::text, a.last_4_digits
    FROM public.accounts a
    WHERE a.id = v_account AND a.user_id = v_user AND a.is_active;
  END IF;
END $function$;
