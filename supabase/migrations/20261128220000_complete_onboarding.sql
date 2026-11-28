-- Phase 2.4: onboarding is one atomic, idempotent call.
--
-- Before, the form made separate requests: create the main account, set the password, then
-- save the profile. If the password or the profile failed, the account stayed created and a
-- retry created ANOTHER one (audit A4).
--
-- Now the server action sets the password first (Supabase Auth, cannot live in SQL) and then
-- calls complete_onboarding(), which creates the main account and completes the profile in
-- one transaction. If the profile is already complete (e.g. the call succeeded but the reply
-- was lost and the user retried), it returns the existing primary account and creates nothing.

CREATE FUNCTION public.complete_onboarding(p jsonb)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_full_name text := btrim(coalesce(p->>'full_name', ''));
  v_currency public.currency_code := coalesce(nullif(p->>'currency', ''), 'DOP')::public.currency_code;
  v_account_name text := btrim(coalesce(p->>'account_name', ''));
  v_institution uuid := nullif(p->>'institution_id', '')::uuid;
  v_type public.account_type := coalesce(nullif(p->>'account_type', ''), 'savings')::public.account_type;
  v_balance numeric := coalesce(nullif(p->>'initial_balance', '')::numeric, 0);
  v_done boolean;
  v_primary uuid;
  v_account uuid;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Serialise concurrent submits of the same user (double click, two tabs).
  PERFORM pg_advisory_xact_lock(hashtext('complete_onboarding:' || v_user::text));

  SELECT pr.onboarding_completed, pr.primary_account_id INTO v_done, v_primary
  FROM public.profiles pr WHERE pr.id = v_user;
  IF coalesce(v_done, false) THEN
    RETURN v_primary;
  END IF;

  IF v_full_name = '' THEN
    RAISE EXCEPTION 'El nombre es requerido' USING ERRCODE = 'check_violation';
  END IF;
  IF v_account_name = '' THEN
    RAISE EXCEPTION 'El nombre de la cuenta es requerido' USING ERRCODE = 'check_violation';
  END IF;
  IF v_type NOT IN ('checking', 'savings', 'cash') THEN
    -- Cards need a limit and investments other fields; they are added later from Cuentas.
    RAISE EXCEPTION 'Tipo de cuenta no válido para el inicio' USING ERRCODE = 'check_violation';
  END IF;
  IF v_type <> 'cash' AND (v_institution IS NULL OR NOT EXISTS (SELECT 1 FROM public.institutions i WHERE i.id = v_institution)) THEN
    RAISE EXCEPTION 'Selecciona una institución financiera' USING ERRCODE = 'check_violation';
  END IF;

  INSERT INTO public.accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, is_active)
  VALUES (v_user, v_institution, v_account_name, v_type, v_currency, v_balance, v_balance, true)
  RETURNING id INTO v_account;

  INSERT INTO public.profiles (id, full_name, currency_preference, onboarding_completed, primary_account_id)
  VALUES (v_user, v_full_name, v_currency, true, v_account)
  ON CONFLICT (id) DO UPDATE SET
    full_name = EXCLUDED.full_name,
    currency_preference = EXCLUDED.currency_preference,
    onboarding_completed = true,
    primary_account_id = EXCLUDED.primary_account_id;

  RETURN v_account;
END $$;

REVOKE ALL ON FUNCTION public.complete_onboarding(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_onboarding(jsonb) TO authenticated;
